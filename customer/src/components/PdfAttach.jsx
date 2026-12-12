import { useRef, useState } from "react";

// Placeholder upload: the file is checked and its name and size are returned.
// Its contents are never read, sent or stored.
const MAX_BYTES = 10 * 1024 * 1024;

export function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isPdf(file) {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}

export default function PdfAttach({
  onFile,
  label = "Upload PDF",
  disabled = false,
  multiple = false,
  className = "attach-button",
}) {
  const inputRef = useRef(null);
  const [error, setError] = useState("");

  function handleChange(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length === 0) return;

    const rejected = files.filter((file) => !isPdf(file) || file.size > MAX_BYTES);
    setError(rejected.length > 0 ? "Only PDF files up to 10 MB." : "");
    files
      .filter((file) => !rejected.includes(file))
      .forEach((file) => onFile({ name: file.name, size: file.size }));
  }

  return (
    <span className="pdf-attach">
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple={multiple}
        hidden
        onChange={handleChange}
      />
      {error && (
        <span className="attach-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
