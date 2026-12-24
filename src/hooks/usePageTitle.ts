import { useEffect } from "react";

/** An empty title leaves the current one, so a parent can't override the child page it renders. */
export const usePageTitle = (title: string | null | undefined) => {
    useEffect(() => {
        if (title) document.title = `${title} · Davelo CS2`;
    }, [title]);
};
