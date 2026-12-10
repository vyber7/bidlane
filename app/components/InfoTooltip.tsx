import { useId, type ReactNode } from "react";
import { FiInfo } from "react-icons/fi";

const sizes = {
  title: { button: "mt-1.5 sm:mt-3", icon: "size-5 sm:size-6" },
  section: { button: "mt-0.5", icon: "size-4" },
  inline: { button: "-my-1", icon: "size-4" },
};

const placements = {
  below: "top-full mt-2",
  above: "bottom-full mb-2",
};

/**
 * A heading followed by an info icon. Hovering, focusing or tapping the icon
 * shows `info` in a pop-up below (or above) the heading row. CSS-only, so it renders in
 * server and client components alike.
 */
export default function InfoTooltip({ heading, label, info, size = "section", placement = "below", className = "" }: {
  heading: ReactNode;
  label: string;
  info: ReactNode;
  size?: keyof typeof sizes;
  placement?: keyof typeof placements;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`relative flex items-start gap-2 sm:gap-3 ${className}`}>
      {heading}
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        className={`peer shrink-0 rounded-full p-1 text-current opacity-60 transition hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-amber-400 ${sizes[size].button}`}
      >
        <FiInfo aria-hidden="true" className={sizes[size].icon} />
      </button>
      <p
        id={id}
        role="tooltip"
        className={`invisible absolute left-0 z-20 ${placements[placement]} max-w-md rounded-lg bg-slate-950 px-3 py-2 text-xs font-normal leading-5 tracking-normal text-white opacity-0 shadow-lg ring-1 ring-white/15 transition peer-hover:visible peer-hover:opacity-100 peer-focus:visible peer-focus:opacity-100`}
      >
        {info}
      </p>
    </div>
  );
}
