import { after } from "next/server";

/**
 * Schedules a non-blocking background task that survives serverless response
 * flushing in Next.js via `after()`, falling back to a detached caught
 * promise outside a request scope (e.g. Jest unit tests).
 */
export function runInBackground(task: () => Promise<void>): void {
    const safeTask = async (): Promise<void> => {
        try {
            await task();
        } catch (error) {
            console.warn("[background-task] task failed:", error);
        }
    };

    try {
        after(safeTask);
    } catch {
        void safeTask();
    }
}
