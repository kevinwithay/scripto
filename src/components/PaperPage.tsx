import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { PageLine } from '../lib/pagination';

interface PaperPageProps {
  lines: PageLine[];
  label?: string;
}

function lineStyle(line: PageLine): CSSProperties {
  const style: CSSProperties = {
    top: line.y,
    fontWeight: line.bold ? 700 : 400,
    fontStyle: line.italic ? 'italic' : 'normal',
  };
  if (line.align === 'right') {
    style.left = 0;
    style.width = line.x;
    style.textAlign = 'right';
  } else if (line.align === 'center') {
    style.left = 0;
    style.width = line.x * 2;
    style.textAlign = 'center';
  } else {
    style.left = line.x;
  }
  return style;
}

/**
 * A pixel-faithful US Letter screenplay page, scaled to fit its container.
 * At 612 × 792 CSS pixels, 1 px equals 1 PDF point, so the preview is the PDF.
 */
export function PaperPage({ lines, label = 'Script page' }: PaperPageProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(612);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scale = Math.min(1, width / 612);
  const innerWidth = width > 612 ? 612 : width;

  return (
    <div className="paper-page-wrap" ref={wrapRef} style={{ height: Math.round(792 * scale) }}>
      <div
        className="paper-page"
        role="document"
        aria-label={label}
        style={{
          width: 612,
          height: 792,
          transform: `scale(${scale})`,
          left: Math.max(0, (innerWidth - 612) / 2),
        }}
      >
        {lines.map((line, index) => (
          <div
            key={index}
            className={`paper-line ${line.bold ? 'is-bold' : ''} ${line.kind === 'page_number' ? 'is-number' : ''}`}
            style={lineStyle(line)}
          >
            {line.text}
          </div>
        ))}
      </div>
    </div>
  );
}
