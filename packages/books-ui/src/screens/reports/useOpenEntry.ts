import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import { queryKeys } from "../../api/keys";
import { useBooksApi, useCompany } from "../../api/provider";
import { useToast } from "../../components/Toast";

/**
 * Opens an entry in its side panel: bank-linked entries on Transactions (`?entry=`), anything else on
 * Journal entries. A line does not say which it is, so the entry is fetched first (into the cache the
 * panel reads). The current period (`from` / `to`) carries over.
 */
export function useOpenEntry() {
  const client = useBooksApi();
  const queryClient = useQueryClient();
  const companyId = useCompany().company?.id ?? null;
  const navigate = useNavigate();
  const { search } = useLocation();
  const toast = useToast();
  return useCallback(
    async (entryId: string) => {
      if (!companyId) return;
      try {
        const detail = await queryClient.fetchQuery({
          queryKey: queryKeys.entry(companyId, entryId),
          queryFn: ({ signal }) => client.entry(companyId, entryId, signal),
        });
        const params = new URLSearchParams();
        const current = new URLSearchParams(search);
        for (const key of ["from", "to"]) {
          const value = current.get(key);
          if (value) params.set(key, value);
        }
        params.set("entry", entryId);
        const path = detail.bankTransactions.length > 0 ? "/transactions" : "/journal-entries";
        navigate(`${path}?${params.toString()}`);
      } catch (error) {
        toast.show(`Could not open the entry: ${error instanceof Error ? error.message : String(error)}`, {
          tone: "error",
        });
      }
    },
    [client, queryClient, companyId, navigate, search, toast],
  );
}
