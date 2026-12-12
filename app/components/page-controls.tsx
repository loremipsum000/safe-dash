import { CaretLeftIcon } from "@loremipsum000/iconography/icons/CaretLeftIcon";
import { CaretRightIcon } from "@loremipsum000/iconography/icons/CaretRightIcon";
import { integer } from "@/lib/domain";

export function PageControls({
  label,
  title,
  page,
  size,
  count,
  change,
  jump = false,
  disabled = false,
  persistent = false,
}: {
  label: string;
  title?: string;
  page: number;
  size: number;
  count: number;
  change: (n: number) => void;
  jump?: boolean;
  disabled?: boolean;
  persistent?: boolean;
}) {
  if (!persistent && count <= size) return null;
  const pages = Math.ceil(count / size);
  return (
    <div className="table-pages header-pages" role="group" aria-label={label + " pages"} title={title}>
      <button
        className="icon-button"
        disabled={disabled || !page}
        aria-label={"Previous " + label}
        onClick={() => change(page - 1)}
      >
        <CaretLeftIcon size={18} aria-hidden="true" />
      </button>
      <span className="page-numbers" aria-live="polite">
        {jump && pages > 1 ? (
          <input
            disabled={disabled}
            key={page}
            aria-label={"Jump to " + label + " page"}
            title={"Enter a page from 1 to " + integer(pages) + " and press Enter"}
            defaultValue={integer(page + 1)}
            inputMode="numeric"
            enterKeyHint="go"
            maxLength={String(pages).length}
            size={integer(pages).length}
            onFocus={(e) => {
              e.currentTarget.value = String(page + 1);
              e.currentTarget.select();
            }}
            onBlur={(e) => {
              e.currentTarget.value = integer(page + 1);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.blur();
              if (e.key !== "Enter") return;
              e.preventDefault();
              const n = Number(e.currentTarget.value);
              if (Number.isInteger(n) && n >= 1 && n <= pages) {
                e.currentTarget.blur();
                if (n !== page + 1) change(n - 1);
              } else e.currentTarget.select();
            }}
          />
        ) : count ? (
          integer(page + 1)
        ) : (
          0
        )}{" "}
        <span className="page-divider">/</span> {integer(pages)}
      </span>
      <button
        className="icon-button"
        disabled={disabled || (page + 1) * size >= count}
        aria-label={"Next " + label}
        onClick={() => change(page + 1)}
      >
        <CaretRightIcon size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
