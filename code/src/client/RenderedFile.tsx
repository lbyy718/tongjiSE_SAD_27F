import { useEffect, useMemo, useRef, useState } from 'react';
import { CodeBlock, MarkdownText, languageForPath } from '@deepseek-ai/dsh-client-ui-primitives';
import mermaidSource from 'mermaid/dist/mermaid.min.js?raw';

export interface FilePreview { path: string; text: string; eof?: boolean }

const labels = { code: { copyLabel: '复制', copiedLabel: '已复制', toolbarLabels: { codeLabel: '代码', wrapLabel: '自动换行', unwrapLabel: '取消换行' } }, footnotes: '脚注' };
function MermaidDiagram({ source }: { source: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const token = useMemo(() => crypto.randomUUID(), [source]);
  const [height, setHeight] = useState(240);
  useEffect(() => {
    setHeight(240);
    const receive = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && event.data?.token === token && Number.isFinite(event.data.height)) setHeight(Math.max(100, Math.min(1600, event.data.height)));
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [token]);
  const html = useMemo(() => {
    const script = mermaidSource.replace(/<\/script/gi, '<\\/script');
    const input = JSON.stringify(source).replace(/</g, '\\u003c');
    return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"><style>body{margin:0;padding:12px;color:#293a38;font:14px system-ui}svg{max-width:100%;height:auto}pre{white-space:pre-wrap;color:#9a3e30}</style></head><body><div id="diagram"></div><script>${script}</script><script>mermaid.initialize({startOnLoad:false,securityLevel:'strict',maxTextSize:50000,maxEdges:300,suppressErrorRendering:true,flowchart:{htmlLabels:false}});(async()=>{try{const result=await mermaid.render('diagram-svg',${input});document.getElementById('diagram').innerHTML=result.svg;document.querySelectorAll('a').forEach(a=>{a.removeAttribute('href');a.removeAttribute('xlink:href')});}catch(error){const pre=document.createElement('pre');pre.textContent='Mermaid 图表无法渲染：'+String(error);document.body.append(pre)}parent.postMessage({token:${JSON.stringify(token)},height:document.documentElement.scrollHeight},'*')})()</script></body></html>`;
  }, [source, token]);
  if (source.length > 50000) return <p className="ts-error">Mermaid 内容超过首版渲染限制，请查看源码。</p>;
  return <iframe ref={frame} className="ts-mermaid-frame" title="Mermaid 图表" sandbox="allow-scripts" srcDoc={html} style={{ height }} />;
}
function markdownParts(text: string): { kind: 'markdown' | 'mermaid'; text: string }[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const parts: { kind: 'markdown' | 'mermaid'; text: string }[] = [];
  let buffer: string[] = [];
  let fence: { char: string; length: number; mermaid: boolean } | undefined;
  for (const line of lines) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence && match) {
      const isMermaid = match[2].trim().toLowerCase() === 'mermaid';
      if (isMermaid) { if (buffer.length) parts.push({ kind: 'markdown', text: buffer.join('\n') }); buffer = []; }
      fence = { char: match[1][0], length: match[1].length, mermaid: isMermaid };
      if (!isMermaid) buffer.push(line);
    } else if (fence && match && match[1][0] === fence.char && match[1].length >= fence.length && !match[2].trim()) {
      if (fence.mermaid) { parts.push({ kind: 'mermaid', text: buffer.join('\n') }); buffer = []; }
      else buffer.push(line);
      fence = undefined;
    } else buffer.push(line);
  }
  if (buffer.length) parts.push({ kind: fence?.mermaid ? 'mermaid' : 'markdown', text: buffer.join('\n') });
  return parts;
}

export function RenderedFile({ file }: { file: FilePreview }) {
  const [raw, setRaw] = useState(false);
  const extension = file.path.split('.').at(-1)?.toLowerCase();
  const markdown = extension === 'md' || extension === 'markdown';
  return <div className="ts-rendered-file"><div className="ts-render-mode"><button className="ts-button" aria-pressed={!raw} onClick={() => setRaw(false)}>渲染</button><button className="ts-button" aria-pressed={raw} onClick={() => setRaw(true)}>源码</button></div>
    {!raw && markdown ? <article className="ts-markdown-document">{markdownParts(file.text).map((part, index) => part.kind === 'mermaid' ? <MermaidDiagram key={index} source={part.text} /> : <MarkdownText key={index} text={part.text} streaming={false} labels={labels} />)}</article> : !raw && (extension === 'mmd' || extension === 'mermaid') ? <MermaidDiagram source={file.text} /> : <CodeBlock code={file.text} lang={languageForPath(file.path)} lineNumbers copyLabel="复制" copiedLabel="已复制" toolbarLabels={labels.code.toolbarLabels} />}
  </div>;
}
