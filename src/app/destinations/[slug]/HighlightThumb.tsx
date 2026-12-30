"use client";

import { useState } from "react";

interface HighlightThumbProps {
  src: string;
  fallbackSrc: string;
  alt: string;
}

export function HighlightThumb({
  src,
  fallbackSrc,
  alt,
}: HighlightThumbProps) {
  const [currentSrc, setCurrentSrc] = useState(src);

  return (
    <img
      src={currentSrc}
      alt={alt}
      onError={() => {
        if (currentSrc !== fallbackSrc) {
          setCurrentSrc(fallbackSrc);
        }
      }}
      className="h-32 w-full rounded-lg border border-border-warm bg-linen object-cover"
    />
  );
}
