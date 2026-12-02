import {highlightTree} from '@lezer/highlight';
import {useContext, useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import ReactMarkdown from 'react-markdown';
import type {ExtraProps} from 'react-markdown';
import remarkGfm from 'remark-gfm';

import {assetUrl} from './api';
import {loadAssetImage} from './asset-image';
import {codeLanguage, highlighter} from './highlighting';
import {useLanguage} from './i18n';
import {MermaidDark, showMermaid} from './mermaid';

function MermaidDiagram({source}: {source: string}) {
  const host = useRef<HTMLDivElement>(null);
  const dark = useContext(MermaidDark);
  const language = useLanguage();
  useEffect(() => showMermaid(host.current!, source, dark), [source, dark, language]);
  return <div ref={host} className="mermaid-diagram" />;
}

function MarkdownPre({node, children}: ExtraProps & {children?: ReactNode}) {
  const code = node?.children[0];
  if (code?.type === 'element' && code.tagName === 'code' && Array.isArray(code.properties.className) &&
    code.properties.className.some((name) => String(name).toLowerCase() === 'language-mermaid')) {
    const text = code.children[0];
    return <MermaidDiagram source={text?.type === 'text' ? text.value : ''} />;
  }
  return <pre>{children}</pre>;
}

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
    pre: MarkdownPre,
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
