import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { playerWarQuery } from "../data/queries.ts";
import { buildPlayerIndex, playerPath, resolvePlayer, type RosterPlayer } from "../utils/players.ts";

const usePlayerIndex = () => {
    const { data } = useQuery(playerWarQuery);
    return useMemo(() => buildPlayerIndex(data?.players ?? []), [data]);
};

/** Comma-separated names; players with a rated page link to it, the rest stay plain text. */
export const RosterPlayers = ({ players }: { players: readonly RosterPlayer[] }) => {
    const index = usePlayerIndex();
    return (
        <>
            {players.map((p, i) => {
                const name = resolvePlayer(index, p);
                return (
                    <React.Fragment key={p.page ?? p.nick}>
                        {i > 0 && ", "}
                        {name ? (
                            <Link to={playerPath(name)} className="hover:text-accent hover:underline">
                                {p.nick}
                            </Link>
                        ) : (
                            p.nick
                        )}
                    </React.Fragment>
                );
            })}
        </>
    );
};
