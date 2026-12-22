import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { eventLogosQuery } from "../data/queries.ts";
import { ThemedImage } from "./ThemedImage.tsx";

interface EventLogoProps {
    slug: string;
    size?: number;
    className?: string;
    /** Keeps names in a list aligned when an event has no logo. */
    reserveSpace?: boolean;
}

export const EventLogo = ({ slug, size = 20, className = "", reserveSpace = false }: EventLogoProps) => {
    const entry = useQuery(eventLogosQuery).data?.[slug];
    const [failedSlug, setFailedSlug] = useState<string | null>(null);

    if (!entry || failedSlug === slug) {
        return reserveSpace ? <span aria-hidden="true" className="shrink-0" style={{ width: size, height: size }} /> : null;
    }

    const src = (file: string) => `${import.meta.env.BASE_URL}logos/events/${file}.webp`;
    return (
        <span className={`inline-flex ${className}`}>
            <ThemedImage
                light={src(entry.light)}
                dark={entry.dark && src(entry.dark)}
                size={size}
                onError={() => setFailedSlug(slug)}
            />
        </span>
    );
};

export const EventTitle = ({ slug, name }: { slug: string; name: string }) => (
    <span className="flex items-center gap-3">
        <EventLogo slug={slug} size={32} />
        {name}
    </span>
);
