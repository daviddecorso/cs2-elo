import { Link } from "react-router-dom";
import { TeamLogo } from "./TeamLogo.tsx";
import { teamPath } from "../utils/teams.ts";

/** Links to `team`'s page; `label` is the displayed name (e.g. VRS's), which also picks the logo. */
export const TeamLink = ({ team, label = team, logoSize }: { team: string; label?: string; logoSize?: number }) => (
    <Link to={teamPath(team)} className="inline-flex items-center gap-2 font-medium text-fg hover:text-accent transition-colors">
        <TeamLogo team={label} size={logoSize} />
        {label}
    </Link>
);
