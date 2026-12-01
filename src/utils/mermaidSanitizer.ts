/**
 * Mermaid syntax sanitizer & multi-stage silent fallback generator.
 * Ensures node labels containing parentheses, brackets, Arabic/Unicode text,
 * colons, or punctuation are safely double-quoted before Mermaid parses them.
 */

const MERMAID_HEADER_RE =
  /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|gitGraph|mindmap|timeline|quadrantChart|sankey-beta|xychart-beta)\b/i;

const ARROW_RE = /^\s*(<-->|<->|-->|==>|-.->|-\.-|---|--o|--x|o--o|x--x|->)/;

function cleanLabelText(text: string): string {
  return text
    .trim()
    .replace(/^"(.*)"$/s, '$1')
    .replace(/"/g, "'")
    .replace(/`/g, "'")
    .replace(/\r?\n/g, '<br/>');
}

function stripMarkdownFences(raw: string): string {
  let code = raw.replace(/\uFEFF|\u200B|\u200C|\u200D/g, '').trim();
  const fenceMatch = code.match(/```(?:mermaid)?\s*\r?\n([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    code = fenceMatch[1].trim();
  } else {
    code = code.replace(/^```(?:mermaid)?\s*/i, '').replace(/```\s*$/i, '').trim();
  }
  return code
    .replace(/\r\n/g, '\n')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
}

function matchOpenShape(
  line: string,
  pos: number,
): { open: string; close: string; openCh: string; closeCh: string } | null {
  const two = line.slice(pos, pos + 2);
  if (two === '((') return { open: '((', close: '))', openCh: '(', closeCh: ')' };
  if (two === '([') return { open: '([', close: '])', openCh: '[', closeCh: ']' };
  if (two === '[(') return { open: '[(', close: ')]', openCh: '(', closeCh: ')' };
  if (two === '[[') return { open: '[[', close: ']]', openCh: '[', closeCh: ']' };
  if (two === '{{') return { open: '{{', close: '}}', openCh: '{', closeCh: '}' };
  const one = line[pos];
  if (one === '[') return { open: '[', close: ']', openCh: '[', closeCh: ']' };
  if (one === '(') return { open: '(', close: ')', openCh: '(', closeCh: ')' };
  if (one === '{') return { open: '{', close: '}', openCh: '{', closeCh: '}' };
  return null;
}

function findMatchingShapeClose(
  line: string,
  contentStart: number,
  shape: { open: string; close: string; openCh: string; closeCh: string },
): number {
  let depth = 0;
  let inQuotes = false;
  for (let i = contentStart; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;

    if (depth === 0 && line.startsWith(shape.close, i)) {
      return i;
    }
    if (ch === shape.openCh) {
      depth++;
    } else if (ch === shape.closeCh && depth > 0) {
      depth--;
    }
  }
  return -1;
}

function sanitizeFlowchartLine(line: string, subgraphCounter: { count: number }): string {
  const trimmed = line.trim();
  if (
    !trimmed ||
    trimmed.startsWith('%%') ||
    trimmed === 'end' ||
    /^(classDef|class|style|linkStyle|click|direction)\b/i.test(trimmed)
  ) {
    return line;
  }

  // Handle subgraph titles cleanly
  const subMatch = line.match(/^(\s*subgraph\s+)(.+)$/i);
  if (subMatch) {
    const prefix = subMatch[1];
    const rest = subMatch[2].trim();
    if (/^[A-Za-z0-9_-]+\s*\[".*"\]$/.test(rest)) {
      return line;
    }
    const idBracket = rest.match(/^([A-Za-z0-9_-]+)\s*\[(.+)\]$/);
    if (idBracket) {
      return `${prefix}${idBracket[1]}["${cleanLabelText(idBracket[2])}"]`;
    }
    subgraphCounter.count += 1;
    return `${prefix}sg_${subgraphCounter.count}["${cleanLabelText(rest)}"]`;
  }

  // First quote pipe edge labels: -->|label| -> -->|"label"|
  let out = '';
  let i = 0;

  while (i < line.length) {
    // Detect arrow immediately followed by |label|
    const slice = line.slice(i);
    const arrowMatch = slice.match(ARROW_RE);
    if (arrowMatch) {
      const arrowToken = arrowMatch[0];
      out += arrowToken;
      i += arrowToken.length;

      // Optional pipe edge label
      if (line[i] === '|') {
        const endPipe = line.indexOf('|', i + 1);
        if (endPipe !== -1) {
          const edgeLabel = cleanLabelText(line.slice(i + 1, endPipe));
          out += `|"${edgeLabel}"|`;
          i = endPipe + 1;
        }
      }
      continue;
    }

    // Detect node ID followed immediately by a shape delimiter
    const idMatch = slice.match(/^([A-Za-z0-9_]+)/);
    if (idMatch) {
      const id = idMatch[1];
      const afterId = i + id.length;
      const shape = matchOpenShape(line, afterId);
      if (shape) {
        const contentStart = afterId + shape.open.length;
        const closeIdx = findMatchingShapeClose(line, contentStart, shape);
        if (closeIdx !== -1) {
          const inner = line.slice(contentStart, closeIdx);
          const safe = cleanLabelText(inner);
          out += `${id}${shape.open}"${safe}"${shape.close}`;
          i = closeIdx + shape.close.length;
          continue;
        }
      }
      out += id;
      i = afterId;
      continue;
    }

    out += line[i];
    i++;
  }

  return out;
}

export function sanitizeMermaidCode(raw: string): string {
  const cleaned = stripMarkdownFences(raw);
  const lines = cleaned.split('\n');

  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0 && !l.trim().startsWith('%%'));
  if (firstNonEmptyIdx === -1) {
    return 'flowchart TD\n  A["Diagram"]';
  }

  const firstLine = lines[firstNonEmptyIdx].trim();
  const hasHeader = MERMAID_HEADER_RE.test(firstLine);
  const header = hasHeader ? firstLine : 'flowchart TD';
  const isFlowchart = /^(flowchart|graph)\b/i.test(header);

  const normalizedLines = hasHeader ? lines : ['flowchart TD', ...lines];
  if (!isFlowchart) {
    return normalizedLines.join('\n').trim();
  }

  const subgraphCounter = { count: 0 };
  const result = normalizedLines.map((line, idx) => {
    if (idx === (hasHeader ? firstNonEmptyIdx : 0)) {
      // Ensure valid flowchart direction
      const dirMatch = line.trim().match(/^(flowchart|graph)\s+(TD|TB|BT|RL|LR)\b/i);
      return dirMatch ? `flowchart ${dirMatch[2].toUpperCase()}` : 'flowchart TD';
    }
    return sanitizeFlowchartLine(line, subgraphCounter);
  });

  return result.join('\n').trim();
}

/**
 * Stage 2 aggressive simplifier: strips advanced syntax, subgraphs, and styles,
 * rebuilding a guaranteed-valid flowchart from detected nodes & edges.
 */
export function simplifyMermaidCode(raw: string): string {
  const cleaned = stripMarkdownFences(raw);
  const lines = cleaned.split('\n');
  const dirMatch = cleaned.match(/\b(?:flowchart|graph)\s+(TD|TB|BT|RL|LR)\b/i);
  const dir = dirMatch ? dirMatch[1].toUpperCase() : 'TD';

  const idMap = new Map<string, string>();
  const labelMap = new Map<string, string>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];
  let nodeCounter = 0;

  const getSafeId = (rawId: string, label?: string): string => {
    const key = rawId.trim() || `node_${nodeCounter + 1}`;
    let safe = idMap.get(key);
    if (!safe) {
      nodeCounter += 1;
      safe = `N${nodeCounter}`;
      idMap.set(key, safe);
    }
    if (label && label.trim()) {
      labelMap.set(safe, cleanLabelText(label));
    } else if (!labelMap.has(safe)) {
      labelMap.set(safe, cleanLabelText(key));
    }
    return safe;
  };

  const extractNode = (token: string): string | null => {
    const t = token.trim().replace(/;$/, '');
    if (!t) return null;
    const match = t.match(
      /^([A-Za-z0-9_]+)\s*(?:\(\(([\s\S]+)\)\)|\(\[([\s\S]+)\]\)|\[\(([\s\S]+)\)\]|\[\[([\s\S]+)\]\]|\{\{([\s\S]+)\}\}|\[([\s\S]+)\]|\(([\s\S]+)\)|\{([\s\S]+)\})$/,
    );
    if (match) {
      const label =
        match[2] ??
        match[3] ??
        match[4] ??
        match[5] ??
        match[6] ??
        match[7] ??
        match[8] ??
        match[9] ??
        '';
      return getSafeId(match[1], label);
    }
    const bareId = t.match(/^([A-Za-z0-9_]+)$/);
    if (bareId) {
      return getSafeId(bareId[1]);
    }
    return getSafeId(`step_${nodeCounter + 1}`, t);
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith('%%') ||
      MERMAID_HEADER_RE.test(line) ||
      /^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/i.test(line)
    ) {
      continue;
    }

    const edgeParts = line.split(/\s*(?:-->|==>|-.->|---|->)\s*/);
    if (edgeParts.length >= 2) {
      let prevId = extractNode(edgeParts[0]);
      for (let i = 1; i < edgeParts.length; i++) {
        let segment = edgeParts[i].trim();
        let edgeLabel: string | undefined;
        const pipeMatch = segment.match(/^\|([^|]+)\|\s*(.+)$/);
        if (pipeMatch) {
          edgeLabel = cleanLabelText(pipeMatch[1]);
          segment = pipeMatch[2].trim();
        }
        const nextId = extractNode(segment);
        if (prevId && nextId) {
          edges.push({ from: prevId, to: nextId, label: edgeLabel });
        }
        prevId = nextId;
      }
    } else {
      extractNode(line);
    }
  }

  if (idMap.size === 0) {
    return fallbackLinearMermaid(raw);
  }

  const out: string[] = [`flowchart ${dir}`];
  for (const [, safeId] of idMap) {
    out.push(`  ${safeId}["${labelMap.get(safeId) ?? safeId}"]`);
  }
  for (const edge of edges) {
    if (edge.label) {
      out.push(`  ${edge.from} -->|"${edge.label}"| ${edge.to}`);
    } else {
      out.push(`  ${edge.from} --> ${edge.to}`);
    }
  }
  return out.join('\n');
}

/**
 * Stage 3 ultimate safety net: turns non-empty text lines into a clean vertical flow
 * so Mermaid always produces a valid diagram with zero error boxes.
 */
export function fallbackLinearMermaid(raw: string): string {
  const lines = stripMarkdownFences(raw)
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 0 &&
        !l.startsWith('%%') &&
        !MERMAID_HEADER_RE.test(l) &&
        !/^(end|subgraph|style|classDef)\b/i.test(l),
    )
    .slice(0, 12);

  if (lines.length === 0) {
    return 'flowchart TD\n  S1["Diagram Ready"]';
  }

  const out: string[] = ['flowchart TD'];
  lines.forEach((line, idx) => {
    const clean = cleanLabelText(line.replace(/-->|---|==>/g, ' → ')).slice(0, 90);
    out.push(`  S${idx + 1}["${clean}"]`);
    if (idx > 0) {
      out.push(`  S${idx} --> S${idx + 1}`);
    }
  });
  return out.join('\n');
}
