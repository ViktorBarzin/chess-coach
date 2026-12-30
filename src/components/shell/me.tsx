import { createContext, useContext } from "react";

import type { MeView } from "#/lib/views";

export const MeContext = createContext<MeView | null>(null);

/** The Player, inside AppShell, which renders pages only once it is known. */
export function useCurrentMe(): MeView {
	const me = useContext(MeContext);
	if (!me) throw new Error("useCurrentMe outside AppShell");
	return me;
}
