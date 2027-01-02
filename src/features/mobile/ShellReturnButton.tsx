import { useTransition } from "react";
import { ChevronLeft } from "lucide-react";

/**
 * The top bar's way back to the phone's Home. T738: leaving a long chart
 * takes a moment, and the pill showed nothing until it was over, so a tap
 * read as ignored. It now marks itself at once while Home is made ready.
 */
export default function ShellReturnButton({ onReturn }: { onReturn: () => void }) {
  const [going, startGoing] = useTransition();
  return (
    <button
      type="button"
      className="mobile-return-bar"
      aria-label="Back to mobile home"
      aria-busy={going}
      onClick={() => {
        if (!going) startGoing(onReturn);
      }}
    >
      <ChevronLeft size={18} aria-hidden="true" />
      Home
    </button>
  );
}
