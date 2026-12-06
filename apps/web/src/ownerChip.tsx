import { EXCHANGE_COLOR, EXCHANGE_NAME } from "./markets";
import { displayColor } from "./shipShape";

/** Corp name and color, the same chip ships use. The local exchange is not a link. */
export function OwnerChip(props: {
  name: string;
  corpId?: string | null;
  marketMaker?: boolean;
  color?: string | null;
  onOpen?: (corpId: string) => void;
}) {
  const maker = props.marketMaker === true;
  const label = maker ? EXCHANGE_NAME : props.name.trim() || "Unknown";
  const background = maker ? EXCHANGE_COLOR : displayColor(props.color);
  const swatch = <span className="swatch" data-corp-color={background} style={{ background }} />;
  if (!maker && props.corpId && props.onOpen) {
    const corpId = props.corpId;
    return (
      <button
        type="button"
        className="ownerbtn"
        data-owner-id={corpId}
        data-owner-name={label}
        data-market-maker="false"
        onClick={(event) => {
          event.stopPropagation();
          props.onOpen?.(corpId);
        }}
      >
        {swatch}
        {label}
      </button>
    );
  }
  return (
    <span className="owner" data-owner-id={props.corpId ?? ""} data-owner-name={label} data-market-maker={maker ? "true" : "false"}>
      {swatch}
      {label}
    </span>
  );
}

/** Small mark on an exchange bid that is buying a good already at target. */
export function SurplusMark(props: { surplus?: boolean }) {
  if (props.surplus !== true) return null;
  return (
    <span className="surplus-tag" data-surplus-bid="true">
      surplus
    </span>
  );
}
