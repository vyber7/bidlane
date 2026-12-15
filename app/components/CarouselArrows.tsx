import type { KeyboardEventHandler } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";

export const carouselButtonClass = "grid size-11 place-items-center rounded-full bg-slate-950/75 text-white hover:bg-slate-950 hover:text-amber-300 focus-visible:outline-amber-400 motion-safe:transition-opacity";

interface CarouselArrowsProps {
  previousLabel: string;
  nextLabel: string;
  onPrevious: () => void;
  onNext: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  visible?: boolean;
}

export default function CarouselArrows({
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  onKeyDown,
  visible = true,
}: CarouselArrowsProps) {
  const arrowClass = `${carouselButtonClass} ${visible ? "pointer-events-auto" : "opacity-0"}`;

  return (
    <div
      className="pointer-events-none absolute inset-x-3 top-1/2 z-10 flex -translate-y-1/2 justify-between"
      onKeyDown={onKeyDown}
    >
      <button type="button" aria-label={previousLabel} onClick={onPrevious} className={arrowClass}>
        <FiChevronLeft size={26} aria-hidden="true" />
      </button>
      <button type="button" aria-label={nextLabel} onClick={onNext} className={arrowClass}>
        <FiChevronRight size={26} aria-hidden="true" />
      </button>
    </div>
  );
}
