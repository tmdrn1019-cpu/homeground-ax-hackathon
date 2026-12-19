import React from 'react';

const base = (size = 20) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true',
});

export function BrandSlashes({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" fill="none" aria-hidden="true">
      <path d="M8.5 3.5L4.5 18.5" stroke="#003B90" strokeWidth="2.3" strokeLinecap="round" />
      <path d="M15.5 3.5L11.5 18.5" stroke="#003B90" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
}

export function BellIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

export function UserIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M20 21a8 8 0 0 0-16 0" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

export function UsersIcon({ size = 22 }) {
  return (
    <svg {...base(size)}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

export function HomeIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
      <path d="M9.5 21v-6h5v6" />
    </svg>
  );
}

export function CalendarIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M16 2.5v4M8 2.5v4M3 10h18" />
      <path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" />
    </svg>
  );
}

export function SendIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M21 3L3 10.5l7.2 2.7L13 21 21 3z" />
    </svg>
  );
}

export function DocIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5L14 2.5z" />
      <path d="M14 2.5v5h5" />
      <path d="M9 12h6M9 16h6" />
    </svg>
  );
}

export function CarIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13" />
      <rect x="3" y="12.5" width="18" height="5.5" rx="2" />
      <path d="M6 18v2M18 18v2M7 15.2h.01M17 15.2h.01" />
    </svg>
  );
}

export function SearchIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.8-3.8" />
    </svg>
  );
}

export function EditIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5z" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function ChevronLeftIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

export function ExpandIcon({ size = 15 }) {
  return (
    <svg {...base(size)}>
      <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 16 }) {
  return (
    <svg {...base(size)}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function ClockIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </svg>
  );
}

export function PinIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M12 21s-6-5.5-6-10a6 6 0 1 1 12 0c0 4.5-6 10-6 10z" />
      <circle cx="12" cy="11" r="2.2" />
    </svg>
  );
}

export function FolderIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M3 6.5a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11z" />
    </svg>
  );
}

export function CameraIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M4 8.5A2 2 0 0 1 6 6.5h2l1.5-2h5l1.5 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

export function GaugeIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M4.5 16.5a8.5 8.5 0 1 1 15 0" />
      <path d="M12 13l4-3.5" />
      <circle cx="12" cy="13.5" r="1.2" />
    </svg>
  );
}

export function CheckCircleIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12.2l2.4 2.4 4.8-5" />
    </svg>
  );
}

export function FuelIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M4 20V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V20" />
      <path d="M3 20h12M7 8h4M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0v-6.5l-2.5-2.5" />
    </svg>
  );
}

export function WalletIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <rect x="3" y="6" width="18" height="13" rx="2.5" />
      <path d="M15.5 12.5h5.5M5 6V5a1.5 1.5 0 0 1 1.5-1.5h10" />
    </svg>
  );
}

export function ParkingIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 16V8h3.2a2.3 2.3 0 0 1 0 4.6H9.5" />
    </svg>
  );
}

export function WrenchIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M14.7 6.3a4.5 4.5 0 0 0 5.6 5.6l-7.9 7.9a2.1 2.1 0 1 1-3-3l7.9-7.9a4.5 4.5 0 0 0-2.6-2.6z" />
    </svg>
  );
}

export function CloseIcon({ size = 18 }) {
  return (
    <svg {...base(size)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
