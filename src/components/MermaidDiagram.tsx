import { useEffect, useId, useState } from 'react';
import { Check, Code2, Copy } from 'lucide-react';
import {
  fallbackLinearMermaid,
  sanitizeMermaidCode,
  simplifyMermaidCode,
} from '../utils/mermaidSanitizer';

type MermaidModule = (typeof import('mermaid'))['default'];
let mermaidInstancePromise: Promise<MermaidModule> | null = null;

function getMermaid(): Promise<MermaidModule> {
  if (!mermaidInstancePromise) {
    mermaidInstancePromise = import('mermaid').then((mod) => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        theme: 'dark',
        securityLevel: 'loose',
        suppressErrorRendering: true,
        flowchart: {
          htmlLabels: true,
          curve: 'basis',
          useMaxWidth: true,
        },
        themeVariables: {
          darkMode: true,
          background: '#090b0f',
          primaryColor: '#131a26',
          primaryTextColor: '#e6ebf2',
          primaryBorderColor: '#3b4d6b',
          secondaryColor: '#101620',
          tertiaryColor: '#0e131b',
          lineColor: '#7dd3fc',
          textColor: '#e6ebf2',
          mainBkg: '#131a26',
          nodeBorder: '#3b4d6b',
          clusterBkg: 'rgba(255, 255, 255, 0.02)',
          clusterBorder: '#263144',
          edgeLabelBackground: '#0d1118',
          fontFamily: "'Segoe UI Variable', 'Segoe UI', Tahoma, sans-serif",
          fontSize: '13px',
        },
      });
      return m;
    });
  }
  return mermaidInstancePromise;
}

interface MermaidDiagramProps {
  code: string;
  description?: string;
}

export function MermaidDiagram({ code, description }: MermaidDiagramProps) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svgHtml, setSvgHtml] = useState<string>('');
  const [effectiveCode, setEffectiveCode] = useState<string>('');
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const renderPipeline = async () => {
      const mermaid = await getMermaid();
      if (cancelled) return;

      const tryRender = async (candidate: string, suffix: string): Promise<string | null> => {
        try {
          await mermaid.parse(candidate);
          const renderId = `ricky-mmd-${reactId}-${Date.now()}-${suffix}`;
          const { svg } = await mermaid.render(renderId, candidate);
          return svg;
        } catch {
          // Silently catch any Mermaid parse/render failure and move to next fallback
          return null;
        }
      };

      const stage1 = sanitizeMermaidCode(code);
      let svg = await tryRender(stage1, 's1');
      let finalCode = stage1;

      if (!svg) {
        const stage2 = simplifyMermaidCode(code);
        svg = await tryRender(stage2, 's2');
        finalCode = stage2;
      }

      if (!svg) {
        const stage3 = fallbackLinearMermaid(code);
        svg = await tryRender(stage3, 's3');
        finalCode = stage3;
      }

      if (!cancelled && svg) {
        setSvgHtml(svg);
        setEffectiveCode(finalCode);
      }
    };

    void renderPipeline();
    return () => {
      cancelled = true;
    };
  }, [code, reactId]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(effectiveCode || code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="mermaid-view">
      <div className="mermaid-toolbar">
        <span className="artifact-muted" dir="auto">
          Say or type edits anytime (e.g. &ldquo;add short subtitles to each step&rdquo;)
        </span>
        <div className="mermaid-toolbar-actions">
          <button
            type="button"
            className={`flat-mini-btn ${showSource ? 'is-active' : ''}`}
            onClick={() => setShowSource((v) => !v)}
          >
            <Code2 size={12} />
            <span>{showSource ? 'Hide Source' : 'Source'}</span>
          </button>
          <button type="button" className="flat-mini-btn" onClick={() => void handleCopy()}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      <div
        className="mermaid-canvas"
        dangerouslySetInnerHTML={{ __html: svgHtml }}
      />

      {description && (
        <p className="artifact-summary" dir="auto">
          {description}
        </p>
      )}

      {showSource && (
        <pre className="mermaid-source" dir="ltr">
          <code>{effectiveCode || code}</code>
        </pre>
      )}
    </div>
  );
}
