import {highlightTree} from '@lezer/highlight';
import {useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import {assetUrl} from './api';
import {loadAssetImage} from './asset-image';
import {codeLanguage, highlighter} from './highlighting';

function MarkdownImage({url, alt}: {url: string; alt: string}) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => loadAssetImage(ref.current!, url), [url]);
  return <img ref={ref} alt={alt} loading="lazy" />;
}

function HighlightedCode({text, language}: {text: string; language: string}) {
  const [highlighted, setHighlighted] = useState<{text: string; language: string; children: ReactNode[]} | null>(null);
  useEffect(() => {
    let cancelled = false;
    const description = codeLanguage(language);
    if (description) void description.load().then((support) => {
      if (cancelled) return;
      const children: ReactNode[] = [];
      let position = 0;
      highlightTree(support.language.parser.parse(text), highlighter, (from, to, classes) => {
        if (from > position) children.push(text.slice(position, from));
        children.push(<span className={classes} key={from}>{text.slice(from, to)}</span>);
        position = to;
      });
      if (position < text.length) children.push(text.slice(position));
      setHighlighted({text, language, children});
    }).catch(() => { /* The code stays readable when a language chunk cannot load. */ });
    return () => { cancelled = true; };
  }, [text, language]);
  return <code className={`language-${language}`}>{highlighted?.text === text && highlighted.language === language ? highlighted.children : text}</code>;
}

export function Markdown({content, projectId, filePath, onNavigate}: {
  content: string; projectId: string; filePath: string; onNavigate?: (path: string) => void;
}) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    code: ({className, children, node: _node, ...props}) => {
      const language = /(?:^|\s)language-([^\s]+)/.exec(className || '')?.[1];
      return language ? <HighlightedCode language={language} text={String(children)} /> : <code {...props} className={className}>{children}</code>;
    },
    img: ({src, alt}) => <MarkdownImage url={typeof src === 'string' ? assetUrl(src, projectId, filePath) : ''} alt={alt || ''} />,
    a: ({href, children}) => {
      const external = /^https?:\/\//i.test(href || '');
      return <a href={href} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined} onClick={(e) => {
        if (!href || external || href.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(href)) return;
        e.preventDefault();
        let decoded: string;
        try { decoded = decodeURIComponent(href.split('#')[0]); } catch { return; }
        const parts = filePath.split('/').slice(0, -1);
        for (const p of decoded.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
        onNavigate?.(parts.join('/'));
      }}>{children}</a>;
    },
  }}>{content}</ReactMarkdown>;
}
