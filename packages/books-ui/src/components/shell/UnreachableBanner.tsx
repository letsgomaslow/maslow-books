import { type Query, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError } from "../../api/client";
import { plainError } from "../../format/plainError";
import { ErrorAlert } from "../ErrorAlert";

const isUnreachable = (q: Query): boolean =>
  q.isActive() &&
  q.state.status === "error" &&
  q.state.error instanceof ApiError &&
  q.state.error.code === "UNREACHABLE";

/**
 * One "can't reach Maslow Books" notice for the whole app, however many queries failed. It shows while any query on
 * screen has failed with `UNREACHABLE`; queries that already have data keep showing it. "Try again" refetches the
 * queries on screen, and the notice goes once the server answers them.
 */
export function UnreachableBanner() {
  const queryClient = useQueryClient();
  const [down, setDown] = useState(false);
  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const update = () => setDown(cache.findAll().some(isUnreachable));
    update();
    return cache.subscribe(update);
  }, [queryClient]);
  if (!down) return null;
  const retry = () => void queryClient.refetchQueries({ type: "active" });
  const { message, fix } = plainError(new ApiError(0, "UNREACHABLE", ""), { onRetry: retry });
  return (
    <div className="mb-unreachable">
      <ErrorAlert message={message} fix={fix} />
    </div>
  );
}
