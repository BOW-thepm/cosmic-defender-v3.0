import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Bold, Italic, Link2, List, ListOrdered, Quote, RemoveFormatting, Strikethrough, Underline } from 'lucide-react';
import { useState } from 'react';
import { Button, Dialog, Field, IconButton } from '../ui.tsx';

export function useRichText(html: string, label: string, onChange: (html: string) => void) {
  return useEditor({
    extensions: [StarterKit.configure({ heading: false, horizontalRule: false, link: { openOnClick: false, autolink: true, defaultProtocol: 'https' } })],
    content: html,
    editorProps: { attributes: { class: 'rich', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label } },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  });
}

export function Toolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState<string | null>(null);
  const on = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), bulletList: e.isActive('bulletList'), orderedList: e.isActive('orderedList'), blockquote: e.isActive('blockquote'), link: e.isActive('link') }) });
  const run = () => editor.chain().focus();
  const saveLink = () => {
    const url = linking!.trim();
    if (!url) run().extendMarkRange('link').unsetLink().run();
    else {
      const href = /^(https?:|mailto:)/i.test(url) ? url : url.includes('@') ? `mailto:${url}` : `https://${url}`;
      if (editor.state.selection.empty && !on.link) run().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href } }] }).run();
      else run().extendMarkRange('link').setLink({ href }).run();
    }
    setLinking(null);
  };
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting" onMouseDown={(e) => { if (!(e.target as Element).closest('dialog')) e.preventDefault(); /* keep typing focus in the editor */ }}>
      <IconButton icon={Bold} label="Bold" aria-pressed={on.bold} onClick={() => run().toggleBold().run()} />
      <IconButton icon={Italic} label="Italic" aria-pressed={on.italic} onClick={() => run().toggleItalic().run()} />
      <IconButton icon={Underline} label="Underline" aria-pressed={on.underline} onClick={() => run().toggleUnderline().run()} />
      <IconButton icon={Strikethrough} label="Strikethrough" aria-pressed={on.strike} onClick={() => run().toggleStrike().run()} />
      <IconButton icon={List} label="Bulleted list" aria-pressed={on.bulletList} onClick={() => run().toggleBulletList().run()} />
      <IconButton icon={ListOrdered} label="Numbered list" aria-pressed={on.orderedList} onClick={() => run().toggleOrderedList().run()} />
      <IconButton icon={Quote} label="Quote" aria-pressed={on.blockquote} onClick={() => run().toggleBlockquote().run()} />
      <IconButton icon={Link2} label="Link" aria-pressed={on.link} onClick={() => setLinking(editor.getAttributes('link').href ?? '')} />
      <IconButton icon={RemoveFormatting} label="Clear formatting" onClick={() => run().unsetAllMarks().clearNodes().run()} />
      {linking !== null && (
        <Dialog title={on.link ? 'Edit link' : 'Add a link'} onClose={() => setLinking(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); saveLink(); }}>
            <Field label="Web or email address" value={linking} onChange={(e) => setLinking(e.target.value)} autoFocus placeholder="example.com" />
            <div className="actions">{on.link && <Button kind="danger" onClick={() => { run().extendMarkRange('link').unsetLink().run(); setLinking(null); }}>Remove link</Button>}<Button type="submit" kind="primary">{on.link ? 'Save link' : 'Add link'}</Button></div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
export { EditorContent };
