import React from 'react';

interface YaraLogoProps {
  studioName?: string;
  compact?: boolean;
}

export const YaraLogo: React.FC<YaraLogoProps> = ({
  studioName = 'YARA OFFICIAL',
  compact = false,
}) => {
  return (
    <div className="flex items-center gap-2.5 select-none min-w-0">
      <svg
        width={compact ? 26 : 30}
        height={compact ? 26 : 30}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <rect
          x="1"
          y="1"
          width="34"
          height="34"
          rx="9"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <path
          d="M10.5 10L18 19.5L25.5 10M18 19.5V26.5"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="font-display font-extrabold tracking-tight text-base whitespace-nowrap truncate">
        {studioName}
      </span>
    </div>
  );
};
