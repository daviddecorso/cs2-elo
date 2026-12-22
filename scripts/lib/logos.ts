import { teamSlug } from "../../src/utils/teams.ts";

export interface LogoEntry {
    slug: string;
    hasDark: boolean;
}

export type LogoManifest = Record<string, LogoEntry>;

/** Event slug → file names (without extension) under `public/logos/events/`. */
export type EventLogoManifest = Record<string, { light: string; dark?: string }>;

export interface EventIcon {
    pagename?: string;
    icon?: string;
    icondark?: string;
    iconurl?: string;
    icondarkurl?: string;
}

/** Named after the image, not the event, so editions of a series share one download. */
export const iconFileName = (image: string): string => teamSlug(image.replace(/\.[a-z0-9]+$/i, ""));

export interface RawTemplate {
    page?: string;
    name?: string;
    template?: string;
    image?: string;
    imagedark?: string;
    imageurl?: string;
    imagedarkurl?: string;
}

export { teamSlug };

export const isDefaultLogo = (tmpl: RawTemplate): boolean => {
    const img = (tmpl.image ?? "").toLowerCase();
    const url = (tmpl.imageurl ?? "").toLowerCase();
    return img.includes("default") || url.includes("default");
};
