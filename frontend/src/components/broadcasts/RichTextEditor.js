import React, { useEffect, useRef } from 'react';
import {
  BoldIcon,
  ItalicIcon,
  ListBulletIcon,
  LinkIcon,
  NumberedListIcon,
  XMarkIcon,
  UserIcon,
} from '@heroicons/react/24/outline';

// Deliberately dependency-free (contentEditable + execCommand). It is a convenience layer, NOT a
// security boundary: the server sanitises the HTML again before it is stored or sent.
const exec = (cmd, value = null) => document.execCommand(cmd, false, value);

const ToolButton = ({ label, onAction, children }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    // mouseDown + preventDefault keeps the text selection in the editor
    onMouseDown={(e) => { e.preventDefault(); onAction(); }}
    className="p-1.5 rounded-md text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-600"
  >
    {children}
  </button>
);

const RichTextEditor = ({ value, onChange, invalid, id }) => {
  const ref = useRef(null);

  // Set the initial HTML once; afterwards the DOM is the source of truth (re-setting it would reset the caret).
  useEffect(() => {
    if (ref.current) {
      ref.current.innerHTML = value || '';
    }
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* not supported */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    // Wrap loose leading text in a paragraph so the first line is a real <p>
    const first = el.firstChild;
    if (first && first.nodeType === Node.TEXT_NODE && first.textContent.trim()) {
      const p = document.createElement('p');
      el.insertBefore(p, first);
      p.appendChild(first);
    }
    onChange(el.innerHTML);
  };

  const block = (tag) => { exec('formatBlock', tag); emit(); };
  const run = (cmd, v) => { exec(cmd, v); emit(); };

  const addLink = () => {
    const url = window.prompt('Link address (https://…)');
    if (!url) return;
    const safe = /^(https?:\/\/|mailto:)/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    run('createLink', safe);
  };

  const onPaste = (e) => {
    // Paste as plain text only
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    exec('insertText', text);
    emit();
  };

  return (
    <div
      className={`rounded-xl border bg-white dark:bg-slate-800 ${
        invalid ? 'border-red-400' : 'border-slate-300 dark:border-slate-600'
      }`}
    >
      <div className="flex flex-wrap items-center gap-0.5 px-2 py-1.5 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-700/50 rounded-t-xl">
        <ToolButton label="Bold" onAction={() => run('bold')}><BoldIcon className="h-4 w-4" /></ToolButton>
        <ToolButton label="Italic" onAction={() => run('italic')}><ItalicIcon className="h-4 w-4" /></ToolButton>
        <ToolButton label="Heading" onAction={() => block('h2')}><span className="px-1 text-sm font-bold">H</span></ToolButton>
        <ToolButton label="Bulleted list" onAction={() => run('insertUnorderedList')}><ListBulletIcon className="h-4 w-4" /></ToolButton>
        <ToolButton label="Numbered list" onAction={() => run('insertOrderedList')}><NumberedListIcon className="h-4 w-4" /></ToolButton>
        <ToolButton label="Quote" onAction={() => block('blockquote')}><span className="px-1 text-sm font-bold">&ldquo;</span></ToolButton>
        <ToolButton label="Link" onAction={addLink}><LinkIcon className="h-4 w-4" /></ToolButton>
        <ToolButton label="Insert first name" onAction={() => run('insertText', '{{first_name}}')}><UserIcon className="h-4 w-4" /></ToolButton>
        <ToolButton label="Clear formatting" onAction={() => { exec('removeFormat'); block('p'); }}><XMarkIcon className="h-4 w-4" /></ToolButton>
      </div>
      <div
        id={id}
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Email content"
        onInput={emit}
        onBlur={emit}
        onPaste={onPaste}
        className="broadcast-editor min-h-[180px] max-h-[320px] overflow-y-auto px-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none"
      />
      <style>{`
        .broadcast-editor p { margin: 0 0 .75rem; }
        .broadcast-editor h2 { font-size: 1.25rem; font-weight: 700; margin: 1rem 0 .5rem; }
        .broadcast-editor ul { list-style: disc; padding-left: 1.5rem; margin: 0 0 .75rem; }
        .broadcast-editor ol { list-style: decimal; padding-left: 1.5rem; margin: 0 0 .75rem; }
        .broadcast-editor blockquote { border-left: 4px solid #edbc5c; padding-left: .75rem; margin: 0 0 .75rem; color: #64748b; }
        .broadcast-editor a { color: #2563eb; text-decoration: underline; }
      `}</style>
    </div>
  );
};

export default RichTextEditor;
