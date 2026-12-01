import { useEffect, useRef } from 'react';
import type { Mood, ThemeName } from '../../shared/ipc';
import { MOOD_ACCENT_OVERRIDE, THEMES } from '../themes';

interface RickyFaceProps {
  mood: Mood;
  theme: ThemeName;
  isConnected: boolean;
  isSpeaking: boolean;
  getOutputAmplitude: () => number;
  getInputAmplitude: () => number;
}

interface FaceVisualState {
  blink: number;
  mouthOpen: number;
  gazeX: number;
  gazeY: number;
  leftScaleY: number;
  rightScaleY: number;
  angryMix: number;
  happyMix: number;
  smileCurve: number;
  mouthHalfWidth: number;
  mouthOffsetX: number;
  glowStrength: number;
}

function lerp(current: number, target: number, factor: number): number {
  return current + (target - current) * factor;
}

export function RickyFace({
  mood,
  theme,
  isConnected,
  isSpeaking,
  getOutputAmplitude,
  getInputAmplitude,
}: RickyFaceProps) {
  const palette = THEMES[theme];
  const moodOverride = MOOD_ACCENT_OVERRIDE[mood];
  const primaryColor = moodOverride?.color ?? palette.accent;
  const glowColor = moodOverride?.glow ?? palette.accentGlow;

  const leftEyeGroupRef = useRef<SVGGElement | null>(null);
  const rightEyeGroupRef = useRef<SVGGElement | null>(null);
  const leftAngryMaskRef = useRef<SVGPolygonElement | null>(null);
  const rightAngryMaskRef = useRef<SVGPolygonElement | null>(null);
  const leftHappyMaskRef = useRef<SVGPathElement | null>(null);
  const rightHappyMaskRef = useRef<SVGPathElement | null>(null);
  const mouthFillRef = useRef<SVGPathElement | null>(null);
  const mouthLineRef = useRef<SVGPathElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const propsRef = useRef({
    mood,
    isConnected,
    isSpeaking,
    getOutputAmplitude,
    getInputAmplitude,
  });
  propsRef.current = {
    mood,
    isConnected,
    isSpeaking,
    getOutputAmplitude,
    getInputAmplitude,
  };

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    // Blink scheduler state
    let nextBlinkAt = lastTime + 2200 + Math.random() * 2400;
    let blinkStartAt = -1;
    let doubleBlinkPending = false;
    const blinkDurationMs = 155;

    // Gaze scheduler state
    let nextGazeAt = lastTime + 1800;
    let targetGazeX = 0;
    let targetGazeY = 0;

    const anim: FaceVisualState = {
      blink: 0,
      mouthOpen: 0,
      gazeX: 0,
      gazeY: 0,
      leftScaleY: 1,
      rightScaleY: 1,
      angryMix: 0,
      happyMix: 0,
      smileCurve: 6,
      mouthHalfWidth: 28,
      mouthOffsetX: 0,
      glowStrength: 1,
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const t = now / 1000;
      const smooth = 1 - Math.exp(-dt * 11);

      const {
        mood: currentMood,
        isConnected: connected,
        isSpeaking: speaking,
        getOutputAmplitude: readOutAmp,
        getInputAmplitude: readInAmp,
      } = propsRef.current;

      // 1. Natural blinking
      if (blinkStartAt < 0 && now >= nextBlinkAt) {
        blinkStartAt = now;
        if (!doubleBlinkPending && Math.random() < 0.18) {
          doubleBlinkPending = true;
        }
      }

      if (blinkStartAt >= 0) {
        const progress = (now - blinkStartAt) / blinkDurationMs;
        if (progress >= 1) {
          anim.blink = 0;
          blinkStartAt = -1;
          if (doubleBlinkPending) {
            doubleBlinkPending = false;
            nextBlinkAt = now + 150;
          } else {
            nextBlinkAt = now + 2400 + Math.random() * 3400;
          }
        } else {
          // Smooth bell curve for eyelid close & open
          anim.blink = Math.sin(progress * Math.PI);
        }
      } else {
        anim.blink = 0;
      }

      // 2. Organic gaze
      if (now >= nextGazeAt) {
        nextGazeAt = now + 1800 + Math.random() * 2800;
        if (currentMood === 'thinking') {
          targetGazeX = 9 + Math.random() * 4;
          targetGazeY = -7 - Math.random() * 3;
        } else if (currentMood === 'focused' || currentMood === 'angry') {
          targetGazeX = (Math.random() - 0.5) * 2.5;
          targetGazeY = 0;
        } else {
          targetGazeX = (Math.random() - 0.5) * 10;
          targetGazeY = (Math.random() - 0.5) * 5;
        }
      }

      if (currentMood === 'thinking') {
        anim.gazeX = lerp(anim.gazeX, 10 + Math.sin(t * 1.4) * 2.5, smooth * 0.6);
        anim.gazeY = lerp(anim.gazeY, -7 + Math.cos(t * 1.1) * 1.5, smooth * 0.6);
      } else {
        anim.gazeX = lerp(anim.gazeX, targetGazeX, smooth * 0.45);
        anim.gazeY = lerp(anim.gazeY, targetGazeY, smooth * 0.45);
      }

      // 3. Mood targets
      let tgtLeftY = 1.0;
      let tgtRightY = 1.0;
      let tgtAngry = 0;
      let tgtHappy = 0;
      let tgtSmile = 6;
      let tgtMouthW = 28;
      let tgtMouthX = 0;

      switch (currentMood) {
        case 'happy':
          tgtLeftY = 0.92;
          tgtRightY = 0.92;
          tgtHappy = 1;
          tgtSmile = 22;
          tgtMouthW = 36;
          break;
        case 'thinking':
          tgtLeftY = 0.95;
          tgtRightY = 0.7;
          tgtSmile = -2;
          tgtMouthW = 20;
          tgtMouthX = 5;
          break;
        case 'angry':
          tgtLeftY = 0.78;
          tgtRightY = 0.78;
          tgtAngry = 1;
          tgtSmile = -14;
          tgtMouthW = 30;
          break;
        case 'focused':
          tgtLeftY = 0.54;
          tgtRightY = 0.54;
          tgtSmile = 0;
          tgtMouthW = 25;
          break;
        case 'neutral':
        default:
          tgtLeftY = 1.0;
          tgtRightY = 1.0;
          tgtSmile = 6;
          tgtMouthW = 28;
          break;
      }

      anim.leftScaleY = lerp(anim.leftScaleY, tgtLeftY, smooth);
      anim.rightScaleY = lerp(anim.rightScaleY, tgtRightY, smooth);
      anim.angryMix = lerp(anim.angryMix, tgtAngry, smooth);
      anim.happyMix = lerp(anim.happyMix, tgtHappy, smooth);
      anim.smileCurve = lerp(anim.smileCurve, tgtSmile, smooth);
      anim.mouthHalfWidth = lerp(anim.mouthHalfWidth, tgtMouthW, smooth);
      anim.mouthOffsetX = lerp(anim.mouthOffsetX, tgtMouthX, smooth);

      // 4. Real-time audio amplitude -> lip-sync
      const rawOutAmp = readOutAmp();
      const rawInAmp = readInAmp();

      const targetMouthOpen =
        rawOutAmp > 0.015 ? Math.min(1, Math.pow(rawOutAmp, 0.8) * 1.15) : 0;
      const mouthLerp = targetMouthOpen > anim.mouthOpen ? 0.45 : 0.22;
      anim.mouthOpen = lerp(anim.mouthOpen, targetMouthOpen, mouthLerp);

      // Subtle breathing & listening reactivity
      const idleBreath = Math.sin(t * 2.1) * 0.018;
      const listenBoost = connected && !speaking ? rawInAmp * 0.35 : 0;
      const speakBoost = anim.mouthOpen * 0.3;
      anim.glowStrength = lerp(anim.glowStrength, 1 + listenBoost + speakBoost, smooth);

      // 5. Apply transforms to Eyes
      const blinkFactor = Math.max(0.06, 1 - anim.blink * 0.94);
      const lScaleY = Math.max(0.06, (anim.leftScaleY + idleBreath) * blinkFactor);
      const rScaleY = Math.max(0.06, (anim.rightScaleY + idleBreath) * blinkFactor);

      if (leftEyeGroupRef.current) {
        leftEyeGroupRef.current.setAttribute(
          'transform',
          `translate(${(116 + anim.gazeX).toFixed(2)}, ${(88 + anim.gazeY).toFixed(2)}) scale(1, ${lScaleY.toFixed(3)})`,
        );
      }
      if (rightEyeGroupRef.current) {
        rightEyeGroupRef.current.setAttribute(
          'transform',
          `translate(${(244 + anim.gazeX).toFixed(2)}, ${(88 + anim.gazeY).toFixed(2)}) scale(1, ${rScaleY.toFixed(3)})`,
        );
      }

      // Angry slant eyelid cutouts (in local eye coordinates centered at 0,0)
      if (leftAngryMaskRef.current && rightAngryMaskRef.current) {
        const drop = anim.angryMix * 30;
        // Left eye: inner right side slants down sharply
        leftAngryMaskRef.current.setAttribute(
          'points',
          `-32,-38 32,-38 32,${(-34 + drop).toFixed(2)} -32,${(-38 + drop * 0.15).toFixed(2)}`,
        );
        // Right eye: inner left side slants down sharply
        rightAngryMaskRef.current.setAttribute(
          'points',
          `-32,-38 32,-38 32,${(-38 + drop * 0.15).toFixed(2)} -32,${(-34 + drop).toFixed(2)}`,
        );
      }

      // Happy upward cheek curve mask (lifts from below eye to create crescent smile eyes)
      if (leftHappyMaskRef.current && rightHappyMaskRef.current) {
        const lift = anim.happyMix * 31;
        const yEdge = 36 - lift * 0.55;
        const yApex = 36 - lift * 1.45;
        const happyPath = `M -34 ${yEdge.toFixed(2)} Q 0 ${yApex.toFixed(2)} 34 ${yEdge.toFixed(2)} L 34 42 L -34 42 Z`;
        leftHappyMaskRef.current.setAttribute('d', happyPath);
        rightHappyMaskRef.current.setAttribute('d', happyPath);
      }

      // 6. Apply dynamic lip-sync mouth path
      const cx = 180 + anim.mouthOffsetX + anim.gazeX * 0.25;
      const cy = 168 + anim.gazeY * 0.2;
      const flutter = anim.mouthOpen > 0.05 ? Math.sin(t * 28) * 1.6 * anim.mouthOpen : 0;
      const halfW = anim.mouthHalfWidth + anim.mouthOpen * 7 + flutter * 0.4;
      const openPx = Math.max(0, anim.mouthOpen * 26 + flutter);
      const curve = anim.smileCurve;

      const x1 = cx - halfW;
      const x2 = cx + halfW;

      if (mouthFillRef.current && mouthLineRef.current) {
        if (openPx > 2.2) {
          // Speaking: smooth organic open mouth driven by real-time amplitude
          const topCtrlY = cy - openPx * 0.48 + curve * 0.22;
          const botCtrlY = cy + openPx * 1.08 + curve * 0.55;
          const cornerY = cy - curve * 0.12;
          const openPath = [
            `M ${x1.toFixed(2)} ${cornerY.toFixed(2)}`,
            `Q ${cx.toFixed(2)} ${topCtrlY.toFixed(2)} ${x2.toFixed(2)} ${cornerY.toFixed(2)}`,
            `Q ${cx.toFixed(2)} ${botCtrlY.toFixed(2)} ${x1.toFixed(2)} ${cornerY.toFixed(2)}`,
            'Z',
          ].join(' ');
          mouthFillRef.current.setAttribute('d', openPath);
          mouthFillRef.current.style.opacity = String(Math.min(0.95, openPx / 9));
          mouthLineRef.current.style.opacity = String(Math.max(0, 1 - openPx / 8));
        } else {
          // Resting expressive mouth line (or thinking subtle pulse)
          const thinkWave = currentMood === 'thinking' ? Math.sin(t * 3.5) * 2.5 : 0;
          const cornerY = cy - curve * 0.18;
          const ctrlY = cy + curve + thinkWave;
          const linePath = `M ${x1.toFixed(2)} ${cornerY.toFixed(2)} Q ${cx.toFixed(2)} ${ctrlY.toFixed(2)} ${x2.toFixed(2)} ${cornerY.toFixed(2)}`;
          mouthLineRef.current.setAttribute('d', linePath);
          mouthLineRef.current.style.opacity = '1';
          mouthFillRef.current.style.opacity = '0';
        }
      }

      if (svgRef.current) {
        svgRef.current.style.filter = `drop-shadow(0 0 ${(14 * anim.glowStrength).toFixed(1)}px ${glowColor})`;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [glowColor]);

  return (
    <div className="ricky-face-stage" aria-label={`Ricky face, mood: ${mood}`}>
      <svg
        ref={svgRef}
        className="ricky-face-svg"
        viewBox="0 0 360 240"
        role="img"
        aria-hidden="false"
      >
        <defs>
          <mask id="ricky-left-eye-mask">
            <rect x="-40" y="-44" width="80" height="88" fill="#ffffff" />
            <polygon ref={leftAngryMaskRef} points="-32,-38 32,-38 32,-38 -32,-38" fill="#000000" />
            <path ref={leftHappyMaskRef} d="M -34 36 Q 0 36 34 36 L 34 42 L -34 42 Z" fill="#000000" />
          </mask>
          <mask id="ricky-right-eye-mask">
            <rect x="-40" y="-44" width="80" height="88" fill="#ffffff" />
            <polygon ref={rightAngryMaskRef} points="-32,-38 32,-38 32,-38 -32,-38" fill="#000000" />
            <path ref={rightHappyMaskRef} d="M -34 36 Q 0 36 34 36 L 34 42 L -34 42 Z" fill="#000000" />
          </mask>
        </defs>

        {/* Left Eye */}
        <g ref={leftEyeGroupRef} transform="translate(116, 88)">
          <rect
            x="-21"
            y="-30"
            width="42"
            height="60"
            rx="21"
            ry="21"
            fill={primaryColor}
            mask="url(#ricky-left-eye-mask)"
            className="ricky-face-shape"
          />
        </g>

        {/* Right Eye */}
        <g ref={rightEyeGroupRef} transform="translate(244, 88)">
          <rect
            x="-21"
            y="-30"
            width="42"
            height="60"
            rx="21"
            ry="21"
            fill={primaryColor}
            mask="url(#ricky-right-eye-mask)"
            className="ricky-face-shape"
          />
        </g>

        {/* Mouth (Lip-sync fill + resting expressive curve) */}
        <path
          ref={mouthFillRef}
          d="M 152 168 Q 180 168 208 168 Q 180 168 152 168 Z"
          fill={primaryColor}
          opacity="0"
          className="ricky-face-shape"
        />
        <path
          ref={mouthLineRef}
          d="M 152 167 Q 180 174 208 167"
          fill="none"
          stroke={primaryColor}
          strokeWidth="5.5"
          strokeLinecap="round"
          className="ricky-face-shape"
        />
      </svg>
    </div>
  );
}
