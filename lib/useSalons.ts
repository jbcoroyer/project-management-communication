"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabaseBrowser } from "./supabaseBrowser";
import { useWorkspace } from "./workspaceContext";
import { useCurrentUser } from "./useCurrentUser";
import { toastError, toastSuccess } from "./toast";
import type {
  Salon,
  SalonBudgetLine,
  SalonChecklistItem,
  SalonContact,
  SalonDocument,
} from "./salonTypes";
import {
  addBudgetLine,
  addChecklistItem,
  addContact,
  addDocument,
  cloneSalon,
  createSalon,
  deleteBudgetLine,
  deleteChecklistItem,
  deleteDocument,
  deleteSalon,
  fetchBudgetLines,
  fetchChecklist,
  fetchContacts,
  fetchDocuments,
  fetchSalonById,
  fetchSalonCalendarRows,
  fetchSalons,
  resolveSalonCreatorName,
  updateBudgetLine,
  updateChecklistItem,
  updateSalon,
  type CreateSalonInput,
  type SalonCalendarRow,
} from "./salonData";
import {
  mirrorChecklistDeleteOntoTasks,
  mirrorChecklistItemOntoTasks,
} from "./salonBoardMirror";
import { useTasks } from "./tasksContext";

/** Dashboard Communication : pastilles calendrier sans checklist/budget org. */
export function useSalonCalendarRows() {
  const supabase = getSupabaseBrowser();
  const { workspaceId } = useWorkspace();
  const [rows, setRows] = useState<SalonCalendarRow[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!workspaceId) {
      setRows([]);
      setLoading(false);
      return;
    }
    try {
      const next = await fetchSalonCalendarRows(supabase, workspaceId);
      setRows(next);
    } catch (err) {
      console.error(err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [supabase, workspaceId]);

  useEffect(() => {
    setLoading(true);
    void reload();
  }, [reload]);

  return { salonRows: rows, loading, reload };
}

export function useSalons() {
  const supabase = getSupabaseBrowser();
  const { workspaceId } = useWorkspace();
  const { user } = useCurrentUser();
  const { setTasks } = useTasks();
  const [salons, setSalons] = useState<Salon[]>([]);
  const [checklist, setChecklist] = useState<SalonChecklistItem[]>([]);
  const [budgetLines, setBudgetLines] = useState<SalonBudgetLine[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!workspaceId) {
      setSalons([]);
      setChecklist([]);
      setBudgetLines([]);
      setLoading(false);
      return;
    }
    try {
      const [s, c, b] = await Promise.all([
        fetchSalons(supabase, workspaceId),
        fetchChecklist(supabase, workspaceId),
        fetchBudgetLines(supabase, workspaceId),
      ]);
      setSalons(s);
      setChecklist(c);
      setBudgetLines(b);
    } catch (err) {
      console.error(err);
      toastError("Chargement salons impossible", { id: "salons-load" });
      setSalons([]);
      setChecklist([]);
      setBudgetLines([]);
    } finally {
      setLoading(false);
    }
  }, [supabase, workspaceId]);

  useEffect(() => {
    setLoading(true);
    void reload();
  }, [reload]);

  const adminName = user?.teamMemberName ?? user?.displayName ?? user?.email ?? "";

  const addSalon = useCallback(
    async (input: CreateSalonInput) => {
      if (!workspaceId) return null;
      try {
        const created = await createSalon(supabase, workspaceId, user?.id ?? null, {
          ...input,
          adminName: input.adminName ?? adminName,
        });
        await reload();
        toastSuccess("Salon créé — checklist poussée au tableau");
        return created;
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Création impossible");
        return null;
      }
    },
    [adminName, reload, supabase, user?.id, workspaceId],
  );

  const patchSalon = useCallback(
    async (id: string, patch: Parameters<typeof updateSalon>[2]) => {
      try {
        const updated = await updateSalon(supabase, id, patch);
        setSalons((prev) => prev.map((s) => (s.id === id ? updated : s)));
        toastSuccess("Salon mis à jour");
        return updated;
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Mise à jour impossible");
        return null;
      }
    },
    [supabase],
  );

  const removeSalon = useCallback(
    async (id: string) => {
      try {
        await deleteSalon(supabase, id);
        await reload();
        toastSuccess("Salon supprimé");
        return true;
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Suppression impossible");
        return false;
      }
    },
    [reload, supabase],
  );

  const duplicateSalon = useCallback(
    async (source: Salon, input: { name: string; startDate: string; endDate: string }) => {
      if (!workspaceId) return null;
      try {
        const created = await cloneSalon(
          supabase,
          workspaceId,
          user?.id ?? null,
          source,
          input,
        );
        await reload();
        toastSuccess("Salon cloné");
        return created;
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Clonage impossible");
        return null;
      }
    },
    [reload, supabase, user?.id, workspaceId],
  );

  const toggleChecklist = useCallback(
    async (id: string, done: boolean) => {
      try {
        const updated = await updateChecklistItem(supabase, id, { done });
        setChecklist((prev) => prev.map((c) => (c.id === id ? updated : c)));
        mirrorChecklistItemOntoTasks(setTasks, updated);
        return updated;
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Checklist impossible");
        return null;
      }
    },
    [setTasks, supabase],
  );

  return {
    salons,
    checklist,
    budgetLines,
    loading,
    reload,
    addSalon,
    patchSalon,
    removeSalon,
    duplicateSalon,
    toggleChecklist,
    workspaceId,
    userId: user?.id ?? null,
    supabase,
  };
}

export function useSalonDetail(salonId: string | null) {
  const supabase = getSupabaseBrowser();
  const { workspaceId } = useWorkspace();
  const { user } = useCurrentUser();
  const { setTasks, loadTasks } = useTasks();
  const adminName = user?.teamMemberName ?? user?.displayName ?? user?.email ?? "";
  const [salon, setSalon] = useState<Salon | null>(null);
  const [checklist, setChecklist] = useState<SalonChecklistItem[]>([]);
  const [documents, setDocuments] = useState<SalonDocument[]>([]);
  const [contacts, setContacts] = useState<SalonContact[]>([]);
  const [budgetLines, setBudgetLines] = useState<SalonBudgetLine[]>([]);
  const [creatorName, setCreatorName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!workspaceId || !salonId) {
      setSalon(null);
      setChecklist([]);
      setDocuments([]);
      setContacts([]);
      setBudgetLines([]);
      setCreatorName(null);
      setLoading(false);
      return;
    }
    try {
      const [found, c, d, k, b] = await Promise.all([
        fetchSalonById(supabase, workspaceId, salonId),
        fetchChecklist(supabase, workspaceId, salonId),
        fetchDocuments(supabase, workspaceId, salonId),
        fetchContacts(supabase, workspaceId, salonId),
        fetchBudgetLines(supabase, workspaceId, salonId),
      ]);
      setSalon(found);
      setChecklist(c);
      setDocuments(d);
      setContacts(k);
      setBudgetLines(b);
      const creator = await resolveSalonCreatorName(supabase, found?.createdBy);
      setCreatorName(creator || adminName || null);
    } catch (err) {
      console.error(err);
      toastError("Chargement fiche salon impossible", { id: "salon-detail-load" });
    } finally {
      setLoading(false);
    }
  }, [adminName, salonId, supabase, workspaceId]);

  useEffect(() => {
    setLoading(true);
    void reload();
  }, [reload]);

  const patchChecklist = useCallback(
    async (id: string, patch: Parameters<typeof updateChecklistItem>[2]) => {
      const updated = await updateChecklistItem(supabase, id, patch);
      setChecklist((prev) => prev.map((c) => (c.id === id ? updated : c)));
      mirrorChecklistItemOntoTasks(setTasks, updated);
      return updated;
    },
    [setTasks, supabase],
  );

  const createChecklist = useCallback(
    async (label: string, dueDate: string | null, assignees?: string[]) => {
      if (!workspaceId || !salonId || !salon) return null;
      const resolved =
        assignees?.length
          ? assignees
          : creatorName || adminName
            ? [creatorName || adminName]
            : [];
      const item = await addChecklistItem(
        supabase,
        workspaceId,
        salonId,
        label,
        dueDate,
        checklist.length,
        {
          salonName: salon.name,
          mode: salon.mode,
          adminName,
          assignees: resolved,
          endDate: salon.endDate,
          status: salon.status,
        },
      );
      setChecklist((prev) => [...prev, item]);
      // Nouvelle tâche board créée côté sync — recharger pour l’afficher tout de suite.
      if (item.taskId) {
        void loadTasks().catch(() => {});
      }
      return item;
    },
    [
      adminName,
      checklist.length,
      creatorName,
      loadTasks,
      salon,
      salonId,
      supabase,
      workspaceId,
    ],
  );

  const removeChecklist = useCallback(
    async (id: string) => {
      const linked = checklist.find((c) => c.id === id);
      await deleteChecklistItem(supabase, id);
      setChecklist((prev) => prev.filter((c) => c.id !== id));
      mirrorChecklistDeleteOntoTasks(setTasks, linked?.taskId);
    },
    [checklist, setTasks, supabase],
  );

  const createDoc = useCallback(
    async (input: Parameters<typeof addDocument>[3]) => {
      if (!workspaceId || !salonId) return null;
      const { document, budgetLine } = await addDocument(
        supabase,
        workspaceId,
        salonId,
        input,
      );
      setDocuments((prev) => [document, ...prev]);
      if (budgetLine) {
        setBudgetLines((prev) => [...prev, budgetLine]);
      }
      return document;
    },
    [salonId, supabase, workspaceId],
  );

  const removeDoc = useCallback(
    async (id: string) => {
      await deleteDocument(supabase, id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
    },
    [supabase],
  );

  const createContact = useCallback(
    async (label: string, value: string) => {
      if (!workspaceId || !salonId) return null;
      const c = await addContact(supabase, workspaceId, salonId, label, value, contacts.length);
      setContacts((prev) => [...prev, c]);
      return c;
    },
    [contacts.length, salonId, supabase, workspaceId],
  );

  const createBudget = useCallback(
    async (input: Parameters<typeof addBudgetLine>[3]) => {
      if (!workspaceId || !salonId) return null;
      const line = await addBudgetLine(supabase, workspaceId, salonId, input);
      setBudgetLines((prev) => [...prev, line]);
      return line;
    },
    [salonId, supabase, workspaceId],
  );

  const patchBudget = useCallback(
    async (id: string, patch: Parameters<typeof updateBudgetLine>[2]) => {
      const line = await updateBudgetLine(supabase, id, patch);
      setBudgetLines((prev) => prev.map((b) => (b.id === id ? line : b)));
      return line;
    },
    [supabase],
  );

  const removeBudget = useCallback(
    async (id: string) => {
      await deleteBudgetLine(supabase, id);
      setBudgetLines((prev) => prev.filter((b) => b.id !== id));
    },
    [supabase],
  );

  const patchSalon = useCallback(
    async (patch: Parameters<typeof updateSalon>[2]) => {
      if (!salonId) return null;
      const updated = await updateSalon(supabase, salonId, patch);
      setSalon(updated);
      return updated;
    },
    [salonId, supabase],
  );

  const removeSalon = useCallback(async () => {
    if (!salonId) return false;
    try {
      await deleteSalon(supabase, salonId);
      toastSuccess("Salon supprimé");
      return true;
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Suppression impossible");
      return false;
    }
  }, [salonId, supabase]);

  const duplicateSalon = useCallback(
    async (input: { name: string; startDate: string; endDate: string }) => {
      if (!workspaceId || !salon) return null;
      try {
        const created = await cloneSalon(
          supabase,
          workspaceId,
          user?.id ?? null,
          salon,
          input,
        );
        toastSuccess("Salon cloné");
        return created;
      } catch (err) {
        toastError(err instanceof Error ? err.message : "Clonage impossible");
        return null;
      }
    },
    [salon, supabase, user?.id, workspaceId],
  );

  return {
    salon,
    checklist,
    documents,
    contacts,
    budgetLines,
    creatorName,
    loading,
    reload,
    patchSalon,
    removeSalon,
    duplicateSalon,
    patchChecklist,
    createChecklist,
    removeChecklist,
    createDoc,
    removeDoc,
    createContact,
    createBudget,
    patchBudget,
    removeBudget,
  };
}
