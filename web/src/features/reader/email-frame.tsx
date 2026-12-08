import { useEffect, useRef, useState } from 'react';

export interface EmailFrameProps {
  /** The document to show: prepared by `prepareHtml` or `textDocument`. */
  html: string;
  title: string;
}

/**
 * The email's content, a page of its own in a frame: sandboxed (no script runs, no form sends),
 * styled by nothing of ours, its links opening new tabs. A light border and a discreet radius set
 * it apart from the panel; as tall as what it shows, so the reader scrolls it with the rest.
 */
export function EmailFrame({ html, title }: EmailFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let observer: ResizeObserver | undefined;
    const measure = () => {
      const body = frame.contentDocument?.documentElement;
      if (body) setHeight(body.scrollHeight);
    };
    const onLoad = () => {
      measure();
      observer?.disconnect();
      const body = frame.contentDocument?.body;
      if (body) {
        observer = new ResizeObserver(measure);
        observer.observe(body);
      }
    };
    frame.addEventListener('load', onLoad);
    return () => {
      frame.removeEventListener('load', onLoad);
      observer?.disconnect();
    };
  }, []);

  return (
    <div className="overflow-hidden rounded-md border bg-white">
      <iframe
        ref={ref}
        title={title}
        srcDoc={html}
        // Same origin, so its height can be read; never scripts: nothing in it runs.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        className="block w-full border-0"
        style={{ height }}
      />
    </div>
  );
}
