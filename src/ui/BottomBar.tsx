import type { Destination } from "../app/navigation";
import styles from "./BottomBar.module.css";
import { BuilderIcon, ProfileIcon, RideIcon, WorkoutsIcon, type IconProps } from "./icons";

const ITEMS: { destination: Destination; label: string; Icon: React.ComponentType<IconProps> }[] = [
  { destination: "workouts", label: "Workouts", Icon: WorkoutsIcon },
  { destination: "builder", label: "Builder", Icon: BuilderIcon },
  { destination: "ride", label: "Ride", Icon: RideIcon },
  { destination: "profile", label: "Profile", Icon: ProfileIcon },
];

interface BottomBarProps {
  current: Destination;
  onGo: (destination: Destination) => void;
}

/** The bar at the bottom with the four destinations. */
export function BottomBar({ current, onGo }: BottomBarProps) {
  return (
    <nav aria-label="Main" className={styles.bar}>
      {ITEMS.map(({ destination, label, Icon }) => (
        <button
          key={destination}
          type="button"
          className={styles.item}
          aria-current={destination === current ? "page" : undefined}
          onClick={() => onGo(destination)}
        >
          <Icon />
          {label}
        </button>
      ))}
    </nav>
  );
}
