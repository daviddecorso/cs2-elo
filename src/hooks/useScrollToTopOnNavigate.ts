import { useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

export function useScrollToTopOnNavigate() {
    const { pathname } = useLocation();
    const navigationType = useNavigationType();

    // A layout effect runs before the pages' own effects, so their deep-link scrollIntoView still wins.
    useLayoutEffect(() => {
        if (navigationType !== "POP") window.scrollTo(0, 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pathname]);
}
