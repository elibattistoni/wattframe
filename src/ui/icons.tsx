/**
 * The icons of the design, copied from the canvas boards.
 * They are decorative: the text next to them names the thing.
 */
export interface IconProps {
  size?: number;
}

/** The icons of the device status pill: crossed out while what they stand for is off. */
interface SlashableIconProps extends IconProps {
  slashed?: boolean;
}

function Stroke({
  size = 22,
  slashed = false,
  children,
}: SlashableIconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
      {slashed ? <path d="M3 3l18 18" /> : null}
    </svg>
  );
}

export function PlusIcon({ size = 18 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function CheckIcon({ size = 18, weight = 2.4 }: IconProps & { weight?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Stroke>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M4 7h16" />
      <path d="M10 11v6M14 11v6" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M9 7V4h6v3" />
    </Stroke>
  );
}

/** The WattFrame mark: four bars in zone colours. */
export function LogoMark({ size = 22 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="13" width="4" height="9" rx="1" fill="var(--zone-2)" />
      <rect x="8" y="8" width="4" height="14" rx="1" fill="var(--zone-3)" />
      <rect x="14" y="3" width="4" height="19" rx="1" fill="var(--zone-4)" />
      <rect x="20" y="10" width="2" height="12" rx="1" fill="var(--zone-1)" />
    </svg>
  );
}

export function WorkoutsIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </Stroke>
  );
}

export function BuilderIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M3 20h18" />
      <path d="M5 20v-6h3v6" />
      <path d="M10 20V8h3v12" />
      <path d="M15 20v-9h3v9" />
    </Stroke>
  );
}

export function RideIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m10 8 6 4-6 4z" />
    </Stroke>
  );
}

/** A warning triangle: "Block change alerts" in the Ride alerts sheet. */
export function AlertIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 4 2.5 20h19z" />
      <path d="M12 10v4M12 17.5h.01" />
    </Stroke>
  );
}

export function ProfileIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </Stroke>
  );
}

export function PencilIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </Stroke>
  );
}

/** "Export": an arrow up from a line. */
export function ExportIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 16V3m-5 5 5-5 5 5M5 21h14" />
    </Stroke>
  );
}

/** "Import": an arrow down onto a line. */
export function ImportIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </Stroke>
  );
}

/** The Sort button of a list: an arrow down beside lines that get shorter. */
export function SortIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M7 4v16" />
      <path d="m3 16 4 4 4-4" />
      <path d="M14 6h7M14 12h5M14 18h3" />
    </Stroke>
  );
}

/** On a row that opens something. */
export function ChevronRightIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="m9 18 6-6-6-6" />
    </Stroke>
  );
}

/** On a row that opens in place. */
export function ChevronDownIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="m6 9 6 6 6-6" />
    </Stroke>
  );
}

/** Moves something up in a list. */
export function ArrowUpIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 19V5M6 11l6-6 6 6" />
    </Stroke>
  );
}

/** Moves something down in a list. */
export function ArrowDownIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M12 5v14M6 13l6 6 6-6" />
    </Stroke>
  );
}

/** A link back to the view this one was opened from. */
export function ChevronLeftIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="m15 18-6-6 6-6" />
    </Stroke>
  );
}

/** Rename: the letter T. */
export function TextIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M4 7V5h16v2" />
      <path d="M12 5v14" />
      <path d="M9 19h6" />
    </Stroke>
  );
}

/** Duplicate: two sheets. */
export function CopyIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </Stroke>
  );
}

/** More actions: three dots. */
export function MoreIcon({ size = 18 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}

/** Start: a filled triangle. */
export function PlayIcon({ size = 18 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4.5v15l13-7.5z" />
    </svg>
  );
}

/** "becomes": between an old value and a new one. */
export function ArrowRightIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </Stroke>
  );
}

/** Empty Planned workouts list: three dashed blocks on a baseline. */
export function EmptyBlocksArt() {
  return (
    <svg width="56" height="40" viewBox="0 0 56 40" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3">
        <rect x="1" y="20" width="12" height="19" rx="2" />
        <rect x="17" y="8" width="12" height="31" rx="2" />
        <rect x="33" y="14" width="12" height="25" rx="2" />
      </g>
      <line x1="0" x2="56" y1="39.5" y2="39.5" stroke="currentColor" />
    </svg>
  );
}

/** Empty Completed workouts list: a dashed power line on a baseline. */
export function EmptyRideArt() {
  return (
    <svg width="56" height="40" viewBox="0 0 56 40" aria-hidden="true">
      <polyline
        points="1,30 12,26 20,12 28,22 36,8 44,18 55,14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="3 3"
        strokeLinejoin="round"
      />
      <line x1="0" x2="56" y1="39.5" y2="39.5" stroke="currentColor" />
    </svg>
  );
}

/** The sliders of "Shown while riding". */
export function SlidersIcon({ size = 22 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

/** The bell of "Block change alerts" on Profile. */
export function BellIcon(props: IconProps) {
  return (
    <Stroke {...props}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Stroke>
  );
}

/** A smart trainer: Profile's Devices rows and the Add device sheet. */
export function TrainerIcon(props: SlashableIconProps) {
  return (
    <Stroke {...props}>
      <circle cx="6" cy="17" r="3" />
      <circle cx="18" cy="17" r="3" />
      <path d="M6 17l4-8h5l3 8" />
      <path d="M10 9 8.5 6H7" />
    </Stroke>
  );
}

/** A heart rate monitor: Profile's Devices rows and the Add device sheet. */
export function HeartIcon(props: SlashableIconProps) {
  return (
    <Stroke {...props}>
      <path d="M19.5 12.6 12 20l-7.5-7.4A4.6 4.6 0 0 1 12 6.5a4.6 4.6 0 0 1 7.5 6.1z" />
    </Stroke>
  );
}

/** A cadence sensor (a crank and its pedal): Profile's Devices rows and the Add device sheet. */
export function CadenceIcon(props: SlashableIconProps) {
  return (
    <Stroke {...props}>
      <circle cx="12" cy="12" r="7" />
      <path d="M12 12l3.5 5.5H19" />
    </Stroke>
  );
}

/** Bluetooth: the device status pill, and the sheets' notes on the permission and Bluetooth off. */
export function BluetoothIcon({ size = 20, slashed }: SlashableIconProps) {
  return (
    <Stroke size={size} slashed={slashed}>
      <path d="m7 7 10 10-5 5V2l5 5L7 17" />
    </Stroke>
  );
}
