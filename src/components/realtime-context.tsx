import { createContext, useContext } from "react";

/** Whether live updates reach this page; off means the queries poll. */
export const RealtimeContext = createContext(false);

export function useRealtimeOn(): boolean {
	return useContext(RealtimeContext);
}
