import { toggleFavorite, useIsFavorite } from "../store/favorites.ts";

export const FavoriteStar = ({ team, className = "" }: { team: string; className?: string }) => {
    const isFavorite = useIsFavorite(team);
    const label = isFavorite ? `Remove ${team} from favorites` : `Add ${team} to favorites`;

    return (
        <button
            type="button"
            onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleFavorite(team);
            }}
            aria-pressed={isFavorite}
            aria-label={label}
            title={label}
            className={`shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-sm cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                isFavorite ? "text-heat" : "text-muted/40 hover:text-muted"
            } ${className}`}
        >
            <svg viewBox="0 0 20 20" className="w-3.5 h-3.5" aria-hidden="true">
                <path
                    d="M10 1.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8L10 14.9l-5.3 2.7 1-5.8L1.5 7.7l5.9-.9z"
                    fill={isFavorite ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                />
            </svg>
        </button>
    );
};
