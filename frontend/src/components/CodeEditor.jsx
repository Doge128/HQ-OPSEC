import Editor from "react-simple-code-editor";
import Prism from "prismjs";
import "prismjs/components/prism-python";
import "prismjs/themes/prism-tomorrow.css";

if (!Prism.languages.duckyscript) {
  Prism.languages.duckyscript = {
    comment: /REM .*/,
    string: /STRING .*/,
    keyword:
      /\b(GUI|WINDOWS|MENU|APP|SHIFT|ALT|CTRL|CONTROL|ENTER|ESCAPE|ESC|TAB|SPACE|DELAY|REPEAT|DEFAULTDELAY|DEFAULT_DELAY|UP|DOWN|LEFT|RIGHT|HOME|END|INSERT|DELETE|PAGEUP|PAGEDOWN|CAPSLOCK|NUMLOCK|F[1-9][0-2]?)\b/,
    number: /\b\d+\b/,
  };
}

export default function CodeEditor({ value, onChange, language = "python", minHeight = 240 }) {
  const grammar = Prism.languages[language] || Prism.languages.clike;
  return (
    <Editor
      value={value}
      onValueChange={onChange}
      highlight={(code) => Prism.highlight(code, grammar, language)}
      padding={10}
      style={{
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 13,
        background: "#0d1117",
        borderRadius: 4,
        minHeight,
        border: "1px solid var(--border)",
      }}
    />
  );
}
