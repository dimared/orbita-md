import {LanguageDescription, LanguageSupport, LRLanguage} from '@codemirror/language';
import {languages} from '@codemirror/language-data';
import {styleTags, tagHighlighter, tags} from '@lezer/highlight';

// Both CodeMirror and rendered Markdown use these exact token classes.
export const highlighter = tagHighlighter([
  {tag: tags.heading, class: 'syntax-heading'},
  {tag: tags.strong, class: 'syntax-strong'},
  {tag: tags.emphasis, class: 'syntax-emphasis'},
  {tag: tags.link, class: 'syntax-link'},
  {tag: tags.url, class: 'syntax-muted'},
  {tag: tags.quote, class: 'syntax-muted'},
  {tag: tags.monospace, class: 'syntax-code'},
  {tag: tags.keyword, class: 'syntax-keyword'},
  {tag: tags.variableName, class: 'syntax-variable'},
  {tag: tags.local(tags.variableName), class: 'syntax-parameter'},
  {tag: [tags.string, tags.regexp], class: 'syntax-string'},
  {tag: [tags.number, tags.bool, tags.null, tags.atom], class: 'syntax-literal'},
  {tag: tags.comment, class: 'syntax-comment'},
  {tag: tags.annotation, class: 'syntax-decorator'},
  {tag: tags.escape, class: 'syntax-escape'},
  {tag: tags.modifier, class: 'syntax-keyword'},
  {tag: [tags.typeName, tags.className, tags.namespace], class: 'syntax-type'},
  {tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], class: 'syntax-function'},
  {tag: [tags.propertyName, tags.attributeName], class: 'syntax-property'},
  {tag: tags.tagName, class: 'syntax-tag'},
  {tag: [tags.meta, tags.processingInstruction], class: 'syntax-muted'},
  {tag: tags.operator, class: 'syntax-operator'},
  {tag: tags.punctuation, class: 'syntax-punctuation'},
  {tag: tags.invalid, class: 'syntax-invalid'},
]);

// Lezer knows where Python annotations and parameters occur, but its default
// token rules leave their names indistinguishable from ordinary variables.
const pythonTypeNames = Array.from({length: 5}, (_, depth) =>
  ['VariableName', 'PropertyName'].map((name) => `TypeDef/${'*/'.repeat(depth)}${name}`),
).flat().join(' ');
const editorLanguages = languages.map((description) => description.name !== 'Python' ? description : LanguageDescription.of({
  name: description.name, alias: description.alias, extensions: description.extensions, filename: description.filename,
  load: async () => {
    const support = await description.load();
    if (!(support.language instanceof LRLanguage)) return support;
    const language = support.language.configure({props: [styleTags({
      [pythonTypeNames]: tags.typeName,
      'ParamList/VariableName': tags.local(tags.variableName),
      'Decorator/At Decorator/VariableName Decorator/PropertyName': tags.annotation,
    })]});
    return new LanguageSupport(language, support.support);
  },
}));

const aliases: Record<string, string> = {shell: 'shell', sh: 'shell', bash: 'shell', zsh: 'shell', node: 'javascript', js: 'javascript', ts: 'typescript', py: 'python', yml: 'yaml', csharp: 'c#', cs: 'c#'};
export function codeLanguage(name: string) {
  const normalized = name.trim().toLowerCase();
  // Unknown fences are deliberately left plain instead of guessing a language.
  return LanguageDescription.matchLanguageName(editorLanguages, aliases[normalized] || normalized, false);
}
export function fileLanguage(filename: string) {
  return LanguageDescription.matchFilename(editorLanguages, filename);
}
