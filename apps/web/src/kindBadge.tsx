import { getBody } from "@acs/astro";

export function kindOf(id: string): string | null {
  try {
    return getBody(id).kind;
  } catch {
    return null;
  }
}

/** Cyan mark so an orbital station is not read as a moon or a rock. */
export function KindBadge(props: { kind: string | null | undefined }) {
  if (props.kind !== "station") return null;
  return (
    <span className="kind-badge" data-kind="station">
      Station
    </span>
  );
}

/** Amber mark for a depot exchange: propellant, life support, and parts. */
export function DepotMark() {
  return (
    <span className="kind-badge depot-badge" data-depot="true">
      Depot
    </span>
  );
}
