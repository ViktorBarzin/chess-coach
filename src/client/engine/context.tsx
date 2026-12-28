/**
 * Which engine the Drill player uses. The app shares one Worker, started on
 * the first play-out; a test provides a fake.
 */
import { createContext, type ReactNode, useContext } from "react";
import { createWorkerEngine, type Engine } from "./engine";

let shared: Engine | null = null;

function sharedWorkerEngine(): Engine {
	shared ??= createWorkerEngine();
	return shared;
}

const EngineContext = createContext<() => Engine>(sharedWorkerEngine);

export function EngineProvider({
	engine,
	children,
}: {
	engine: () => Engine;
	children: ReactNode;
}) {
	return (
		<EngineContext.Provider value={engine}>{children}</EngineContext.Provider>
	);
}

/** A getter, so the Worker starts only when a play-out needs it. */
export function useEngine(): () => Engine {
	return useContext(EngineContext);
}
