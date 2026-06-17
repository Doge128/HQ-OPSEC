import { useEffect, useState } from "react";
import "./TypingIndicator.css";

const PHRASES = [
  "Analyzing...",
  "Processing recon data...",
  "Consulting the databanks...",
  "Running inference...",
];

export default function TypingIndicator() {
  const [phraseIndex, setPhraseIndex] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setPhraseIndex((i) => (i + 1) % PHRASES.length);
    }, 2200);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="typing-indicator">
      <span className="typing-cursor" />
      <span className="typing-dots">
        <span /><span /><span />
      </span>
      <span className="typing-text">{PHRASES[phraseIndex]}</span>
    </div>
  );
}
