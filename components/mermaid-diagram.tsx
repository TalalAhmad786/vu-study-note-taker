'use client';

import { useEffect, useId, useState } from 'react';

// Renders a ```mermaid block from generated notes. Mermaid is large, so it loads only when a page
// actually has a diagram. Diagrams are checked on the server before saving; if one still fails
// here, its source is shown so no content is hidden.
export function MermaidDiagram({ code }: { code: string }) {
  const id = `mmd-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [svg, setSvg] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Follow the app's theme (the .dark class), not the OS setting: the pages themselves stay light.
    const dark = document.documentElement.classList.contains('dark');
    import('mermaid').then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' });
      try {
        const { svg: out } = await mermaid.render(id, code);
        if (!cancelled) setSvg(out);
      } catch {
        document.getElementById(`d${id}`)?.remove();  // Mermaid leaves an error graphic in <body>
        if (!cancelled) setFailed(true);
      }
    });
    return () => { cancelled = true; };
  }, [code, id]);

  if (failed) {
    return (
      <div className="not-prose my-4 rounded-lg border border-dashed p-3 text-sm">
        <p className="mb-2 text-muted-foreground">This diagram could not be drawn; its parts and labels:</p>
        <pre className="overflow-x-auto text-xs whitespace-pre-wrap">{code}</pre>
      </div>
    );
  }
  return svg
    ? <div className="not-prose my-4 flex justify-center overflow-x-auto rounded-lg border bg-card p-3 [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />
    : <div className="not-prose my-4 h-40 animate-pulse rounded-lg bg-muted/60" aria-label="Drawing diagram" />;
}
