import { ContactList, ContactListHandle } from "@/components/grid/ContactList";
import { useThemeColor } from "@/hooks/use-theme-color";
import {
  Contact,
  contactStatusOptions,
  EmailConflict,
  getEmailConflict,
  Status,
  useCreateContactMutation,
  useUpdateContactMutation,
} from "@/services/contactsApi";
import { Ionicons } from "@expo/vector-icons";
import { skipToken } from "@reduxjs/toolkit/query";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Select } from "../ui/Select";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { CALL_NOTE_MAX_LENGTH } from "../contacts/NoteCell";
import {
  ToDoType,
  useCreateTodoMutation,
  useGetTodosByContactQuery,
  useUpdateTodoMutation,
} from "@/services/todoApi";
import { useGetContactEmailsQuery } from "@/services/emailApi";
import { formatPhoneDisplay } from "@/utils/phone";
import { withNoteDate } from "@/utils/callNote";
import { useGetGroupsQuery } from "@/services/groupsApi";
import type { SelectOption } from "../ui/select.types";

type Mode = "create" | "edit";

// Les deux selects remplissent leur demi-colonne (au lieu du minWidth 170 par défaut).
const GROUP_SELECT_STYLES = {
  container: { minWidth: 0 },
  trigger: { width: "100%", minWidth: 0, height: 40 },
};

type ContactDraft = {
  id?: string;
  firstName: string;
  lastName: string;
  email: string;
  function: string;
  status: Status;
  phoneNumber: string[];
  groupId: string;
  subGroupId: string;
  lastContact: string;
  lastEmail: string;
  /** Note (mode Call), "" = pas de note. */
  callNote: string;
};

type Props = {
  mode: Mode;
  initialContact?: Contact | null;
  groupIdSelected?: string | null;
  subGroupIdSelected?: string | null;
  onClose: () => void;
  onSaved?: (contact: Contact) => void;

  // Option B: le parent gère la suppression
  onRequestDelete?: (contact: Contact) => void;

  /** Ouvre un autre contact dans la fiche (ex. celui qui possède déjà l'email). */
  onOpenContact?: (contactId: string) => void;
};

function makeDraftFromContact(c: Contact): ContactDraft {
  return {
    id: c.id,
    firstName: c.firstName ?? "",
    lastName: c.lastName ?? "",
    email: c.email ?? "",
    function: c.function ?? "",
    status: c.status ?? Status.NO_EXCHANGE,
    phoneNumber: c.phoneNumber ?? [],
    groupId: c.groupId,
    subGroupId: c.subGroupId,
    lastContact: c.lastContact ?? "",
    lastEmail: c.lastEmail ?? "",
    callNote: c.callNote ?? "",
  };
}

/** Payload envoyé au serveur (création / auto-save) à partir du brouillon. */
function draftToDto(draft: ContactDraft) {
  const phoneNumber = (draft.phoneNumber ?? [])
    .map((p) => p.trim())
    .filter(Boolean);

  return {
    firstName: draft.firstName.trim(),
    lastName: draft.lastName.trim(),
    function: draft.function.trim(),
    status: draft.status,
    email: draft.email.trim(),
    phoneNumber,
    lastContact: draft.lastContact.trim(),
    lastEmail: draft.lastEmail.trim(),
    callNote: draft.callNote.trim() || null,
    groupId: draft.groupId,
    subGroupId: draft.subGroupId,
  };
}

function makeEmptyDraft(
  seletedGroupId?: string | null,
  selectedSubGroupId?: string | null
): ContactDraft {
  return {
    firstName: "",
    lastName: "",
    email: "",
    function: "",
    status: Status.NO_EXCHANGE,
    phoneNumber: ["", ""],
    // Pré-remplissage seulement si un sous-groupe est choisi dans la barre du
    // haut : le groupe seul peut y avoir été sélectionné automatiquement, et
    // l'utilisateur croirait alors le choix déjà fait.
    groupId: selectedSubGroupId ? (seletedGroupId ?? "-1") : "-1",
    subGroupId: selectedSubGroupId ?? "-1",
    lastContact: "",
    lastEmail: "",
    callNote: "",
  };
}

export function ContactInfos({
  mode,
  initialContact,
  groupIdSelected,
  subGroupIdSelected,
  onClose,
  onSaved,
  onRequestDelete,
  onOpenContact,
}: Props) {
  const background = useThemeColor({}, "backgroundDark");
  const text = useThemeColor({ dark: "#F9FAFB" }, "text");
  const border = useThemeColor({ dark: "#1F2937" }, "text");
  const muted = useThemeColor({ dark: "#9CA3AF" }, "text");

  const listRef = useRef<ContactListHandle>(null);

  const [createContact, { isLoading: isCreating }] = useCreateContactMutation();
  const [updateContact, { isLoading: isUpdating }] = useUpdateContactMutation();
  const saving = isCreating || isUpdating;

  // Mode/Contact "effectifs" internes (create -> edit après save)
  const [effectiveMode, setEffectiveMode] = useState<Mode>(mode);
  const [effectiveContact, setEffectiveContact] = useState<Contact | null>(
    initialContact ?? null
  );

  // Draft affiché
  // Champ téléphone en cours de saisie (valeur brute) ; les autres sont formatés.
  const [focusedPhone, setFocusedPhone] = useState<0 | 1 | null>(null);
  const phoneValue = (i: 0 | 1) => {
    const v = draft.phoneNumber[i] ?? "";
    return focusedPhone === i ? v : formatPhoneDisplay(v);
  };

  const [draft, setDraft] = useState<ContactDraft>(() => {
    if (mode === "edit" && initialContact)
      return makeDraftFromContact(initialContact);
    return makeEmptyDraft(groupIdSelected, subGroupIdSelected);
  });

  // Email refusé par le serveur car déjà utilisé (pop-up ouverte si non null).
  const [emailConflict, setEmailConflict] = useState<
    (EmailConflict & { email: string }) | null
  >(null);

  // Dernier payload envoyé (ou chargé) : l'auto-save ne part que s'il diffère.
  const lastSavedKeyRef = useRef<string>("");

  // Note datée : contenu au moment où l'utilisateur entre dans le champ ; à la
  // sortie, le texte ajouté à la fin est préfixé par la date (utils/callNote).
  const noteAtFocusRef = useRef<string>("");

  // Resync quand le parent ouvre un autre contact (édition), ou change le
  // groupe / sous-groupe de la barre d'outils (création, pour le pré-remplissage).
  // En édition, la barre d'outils ne doit PAS réinitialiser la fiche : elle
  // repartirait de `initialContact` (instantané d'ouverture) et l'auto-save
  // renverrait d'anciennes valeurs (ex. remettre l'ancien sous-groupe).
  // La clé suit toujours `mode` : la fiche reste montée (masquée) quand elle est
  // fermée, avec mode="edit" sans contact ; passer en création doit la changer.
  const resyncKey =
    mode === "edit"
      ? `edit:${initialContact?.id ?? ""}`
      : `create:${groupIdSelected ?? ""}:${subGroupIdSelected ?? ""}`;

  useEffect(() => {
    setEffectiveMode(mode);
    setEffectiveContact(initialContact ?? null);

    if (mode === "edit" && initialContact) {
      const next = makeDraftFromContact(initialContact);
      setDraft(next);
      // Valeurs chargées = déjà en base : pas de PATCH inutile à l'ouverture.
      lastSavedKeyRef.current = JSON.stringify(draftToDto(next));
    } else {
      setDraft(makeEmptyDraft(groupIdSelected, subGroupIdSelected));
      lastSavedKeyRef.current = "";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resyncKey]);

  // Groupe / sous-groupe (même requête que l'écran Contacts : servie par le cache RTK).
  const { data: groups = [] } = useGetGroupsQuery();

  const groupOptions = useMemo<SelectOption<string>[]>(
    () => groups.map((g) => ({ value: g.id, label: g.name })),
    [groups]
  );

  const subGroupsOfDraft = useMemo(
    () => groups.find((g) => g.id === draft.groupId)?.subGroups ?? [],
    [groups, draft.groupId]
  );

  const subGroupOptions = useMemo<SelectOption<string>[]>(
    () => subGroupsOfDraft.map((sg) => ({ value: sg.id, label: sg.name })),
    [subGroupsOfDraft]
  );

  // Groupe + sous-groupe renseignés et cohérents (le serveur refuse sinon).
  // Tant que les groupes ne sont pas chargés, on ne bloque pas.
  const hasGroupAndSubGroup = useMemo(() => {
    if (!draft.groupId || draft.groupId === "-1") return false;
    if (!draft.subGroupId || draft.subGroupId === "-1") return false;
    // Groupe absent de la liste (pas encore chargée, droits…) : le serveur tranche.
    if (!groups.some((g) => g.id === draft.groupId)) return true;
    return subGroupsOfDraft.some((sg) => sg.id === draft.subGroupId);
  }, [draft.groupId, draft.subGroupId, groups, subGroupsOfDraft]);

  const selectDraftGroup = useCallback(
    (nextGroupId: string) => {
      setDraft((d) => {
        if (d.groupId === nextGroupId) return d;
        const subs = groups.find((g) => g.id === nextGroupId)?.subGroups ?? [];
        // Un seul sous-groupe : sélection automatique, sinon à choisir.
        return {
          ...d,
          groupId: nextGroupId,
          subGroupId: subs.length === 1 ? subs[0].id : "-1",
        };
      });
    },
    [groups]
  );

  const shouldFetch = effectiveMode === "edit" && !!effectiveContact?.id;

  const queryArg = useMemo(() => {
    return shouldFetch ? { contactId: effectiveContact!.id } : skipToken;
  }, [shouldFetch, effectiveContact]);

  const { data: emails = [], isLoading: listEmailIsLoading } =
    useGetContactEmailsQuery(queryArg);

  const emailRows = useMemo(() => {
    return emails.map((e) => ({
      id: e.id,
      sentAt: e.sentAt ?? e.createdAt ?? "",
      subject: e.subject || "(sans sujet)",
    }));
  }, [emails]);

  // Todo
  const [createTodo] = useCreateTodoMutation();
  const [updateTodo] = useUpdateTodoMutation();

  const todosQueryArg = useMemo(() => {
    return shouldFetch ? { contactId: effectiveContact!.id } : skipToken;
  }, [shouldFetch, effectiveContact]);

  const { data: todos = [], isLoading: todosIsLoading } =
    useGetTodosByContactQuery(todosQueryArg);

  const todosById = useMemo(() => {
    return new Map(todos.map((t) => [t.id, t]));
  }, [todos]);

  const serviceRows = useMemo(() => {
    return todos
      .filter((t) => t.type === ToDoType.SERVICE)
      .map((t) => ({
        id: t.id,
        sentAt: t.toDoAt,
        subject: t.title,
        checked: t.done,
      }));
  }, [todos]);

  const reminderRows = useMemo(() => {
    return todos
      .filter((t) => t.type === ToDoType.REMINDER)
      .map((t) => ({
        id: t.id,
        sentAt: t.toDoAt,
        subject: t.title,
        checked: t.done,
      }));
  }, [todos]);

  const onAddService = useCallback(
    async (sentAtISO: string, subject: string) => {
      const contactId = effectiveContact?.id;
      if (!contactId) return;

      await createTodo({
        contactId,
        type: ToDoType.SERVICE,
        title: subject,
        toDoAt: sentAtISO,
        done: false,
      }).unwrap();
    },
    [createTodo, effectiveContact?.id]
  );

  const onAddReminder = useCallback(
    async (sentAtISO: string, subject: string) => {
      const contactId = effectiveContact?.id;
      if (!contactId) return;

      await createTodo({
        contactId,
        type: ToDoType.REMINDER,
        title: subject,
        toDoAt: sentAtISO,
        done: false,
      }).unwrap();
    },
    [createTodo, effectiveContact?.id]
  );

  const setTodoDone = useCallback(
    async (todoId: string, done: boolean) => {
      const contactId = effectiveContact?.id;
      if (!contactId) return;

      await updateTodo({
        id: todoId,
        contactId,
        data: { done },
      }).unwrap();
    },
    [effectiveContact?.id, updateTodo]
  );

  const toggleTodoDone = useCallback(
    async (todoId: string) => {
      const todo = todosById.get(todoId);
      if (!todo) return;
      await setTodoDone(todoId, !todo.done);
    },
    [setTodoDone, todosById]
  );

  // Todo END

  const toDto = useCallback(() => draftToDto(draft), [draft]);

  // Create: bouton save activé seulement si prénom/nom/email remplis
  const canSaveCreate = useMemo(() => {
    if (effectiveMode !== "create") return false;
    return (
      !!draft.firstName.trim() &&
      !!draft.lastName.trim() &&
      !!draft.email.trim() &&
      hasGroupAndSubGroup
    );
  }, [
    draft.email,
    draft.firstName,
    draft.lastName,
    effectiveMode,
    hasGroupAndSubGroup,
  ]);

  // Auto-save en EDIT (debounced)
  useEffect(() => {
    if (effectiveMode !== "edit") return;
    const id = effectiveContact?.id;
    if (!id) return;
    // Changement de groupe en cours : on attend le choix du sous-groupe.
    if (!hasGroupAndSubGroup) return;

    const payload = toDto();
    const key = JSON.stringify(payload);

    if (key === lastSavedKeyRef.current) return;

    const t = setTimeout(async () => {
      try {
        const updated = await updateContact({ id, data: payload }).unwrap();
        setEffectiveContact(updated);
        lastSavedKeyRef.current = key;
        onSaved?.(updated);
      } catch (err) {
        const conflict = getEmailConflict(err);
        if (conflict) {
          setEmailConflict({ ...conflict, email: payload.email });
        }
        // Optionnel: toast/rollback (autres erreurs)
      }
    }, 700);

    return () => clearTimeout(t);
  }, [
    draft,
    effectiveContact?.id,
    effectiveMode,
    hasGroupAndSubGroup,
    onSaved,
    toDto,
    updateContact,
  ]);

  // Save manuel uniquement en CREATE
  const onSave = useCallback(async () => {
    if (effectiveMode !== "create") return;

    if (!canSaveCreate) return;
    if (!draft.groupId || draft.groupId === "-1") return;
    if (!draft.subGroupId || draft.subGroupId === "-1") return;

    const payload = toDto();
    try {
      const created = await createContact(payload).unwrap();

      setEffectiveMode("edit");
      setEffectiveContact(created);
      setDraft(makeDraftFromContact(created));

      lastSavedKeyRef.current = JSON.stringify(payload);

      onSaved?.(created);
    } catch (err) {
      const conflict = getEmailConflict(err);
      if (conflict) {
        setEmailConflict({ ...conflict, email: payload.email });
      }
      // Optionnel: toast (autres erreurs)
    }
  }, [
    canSaveCreate,
    createContact,
    draft.groupId,
    draft.subGroupId,
    effectiveMode,
    onSaved,
    toDto,
  ]);

  // --- Pop-up « email déjà utilisé » (409 du serveur) ---
  const closeEmailConflict = useCallback(() => {
    setEmailConflict(null);
    // En édition : on remet l'email enregistré, sinon chaque auto-save
    // suivante (même sur un autre champ) renverrait le doublon -> 409 en boucle.
    // En création : on garde la saisie pour que l'utilisateur la corrige.
    if (effectiveMode === "edit" && effectiveContact) {
      const savedEmail = effectiveContact.email ?? "";
      setDraft((d) => ({ ...d, email: savedEmail }));
    }
  }, [effectiveContact, effectiveMode]);

  const openConflictingContact = useCallback(() => {
    const existingId = emailConflict?.existingContactId;
    closeEmailConflict();
    if (existingId) onOpenContact?.(existingId);
  }, [closeEmailConflict, emailConflict, onOpenContact]);

  const saveDisabled = effectiveMode === "create" && (saving || !canSaveCreate);

  const requestDelete = useCallback(() => {
    if (effectiveMode !== "edit") return;
    if (!effectiveContact) return;
    onRequestDelete?.(effectiveContact);
  }, [effectiveContact, effectiveMode, onRequestDelete]);

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: background, borderColor: border },
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.topLeft}>
          <TextInput
            value={draft.lastName}
            onChangeText={(v) => setDraft((d) => ({ ...d, lastName: v }))}
            style={[styles.title, { color: text }]}
            placeholder="Nom"
            placeholderTextColor={muted}
          />
          <TextInput
            value={draft.firstName}
            onChangeText={(v) => setDraft((d) => ({ ...d, firstName: v }))}
            style={[styles.title, { color: text }]}
            placeholder="Prénom"
            placeholderTextColor={muted}
          />
        </View>

        <View style={styles.topRight}>
          {effectiveMode === "create" ? (
            <Pressable
              onPress={onSave}
              disabled={saveDisabled}
              hitSlop={10}
              style={({ pressed }) => {
                const disabled = saveDisabled;

                return [
                  styles.iconBtn,
                  {
                    backgroundColor: disabled
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(255,255,255,0.16)",
                    opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
                  },
                ];
              }}
              accessibilityRole="button"
              accessibilityLabel="Sauvegarder"
            >
              <Ionicons
                name="save-outline"
                size={26}
                color={saveDisabled ? "#94A3B8" : "#FFFFFF"}
              />
            </Pressable>
          ) : null}

          {effectiveMode === "edit" ? (
            <Pressable
              onPress={requestDelete}
              hitSlop={10}
              style={({ pressed }) => [
                styles.iconBtn,
                {
                  backgroundColor: "rgba(255,255,255,0.16)",
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Supprimer"
            >
              <Ionicons name="trash-outline" size={24} color="#FFFFFF" />
            </Pressable>
          ) : null}

          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: pressed ? 0.7 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Fermer"
          >
            <Ionicons name="close" size={30} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>

      {/* 1re ligne : Groupe / Sous-groupe seuls, alignés sur les colonnes du dessous */}
      <View style={styles.groupRow}>
        <View style={styles.groupField}>
          <Text style={[styles.label, { color: muted }]}>Groupe</Text>
          <Select<string>
            label="Groupe"
            value={
              draft.groupId && draft.groupId !== "-1" ? draft.groupId : null
            }
            options={groupOptions}
            onChange={selectDraftGroup}
            placeholder="Choisir un groupe"
            searchable
            showLabel={false}
            styles={GROUP_SELECT_STYLES}
          />
        </View>

        <View style={styles.groupField}>
          <Text style={[styles.label, { color: muted }]}>Sous-groupe</Text>
          <Select<string>
            label="Sous-groupe"
            value={
              draft.subGroupId && draft.subGroupId !== "-1"
                ? draft.subGroupId
                : null
            }
            options={subGroupOptions}
            onChange={(v) => setDraft((d) => ({ ...d, subGroupId: v }))}
            placeholder="Choisir un sous-groupe"
            searchable
            showLabel={false}
            disabled={subGroupOptions.length === 0}
            styles={GROUP_SELECT_STYLES}
          />
        </View>

        {/* case vide = largeur de la colonne Statut */}
        <View style={styles.groupField} />
      </View>

      <View style={styles.content}>
        <View style={styles.inputsCol}>
          <Text style={[styles.label, { color: muted }]}>Poste</Text>
          <TextInput
            value={draft.function}
            onChangeText={(v) => setDraft((d) => ({ ...d, function: v }))}
            style={[styles.input, { borderColor: border, color: text }]}
            placeholder="Chargé de recrutement"
            placeholderTextColor={muted}
            autoCapitalize="none"
          />

          <Text style={[styles.label, { color: muted }]}>Email</Text>
          <TextInput
            value={draft.email}
            onChangeText={(v) => setDraft((d) => ({ ...d, email: v }))}
            style={[styles.input, { borderColor: border, color: text }]}
            placeholder="marie.dupont@email.com"
            placeholderTextColor={muted}
            autoCapitalize="none"
          />
        </View>

        <View style={styles.inputsCol}>
          <Text style={[styles.label, { color: muted }]}>Téléphone 1</Text>
          <TextInput
            value={phoneValue(0)}
            onFocus={() => setFocusedPhone(0)}
            onBlur={() => setFocusedPhone(null)}
            onChangeText={(v) =>
              setDraft((d) => ({
                ...d,
                phoneNumber: [v, d.phoneNumber[1] ?? ""],
              }))
            }
            style={[styles.input, { borderColor: border, color: text }]}
            placeholder="+33 6 00 00 00 00"
            placeholderTextColor={muted}
          />

          <Text style={[styles.label, { color: muted }]}>Téléphone 2</Text>
          <TextInput
            value={phoneValue(1)}
            onFocus={() => setFocusedPhone(1)}
            onBlur={() => setFocusedPhone(null)}
            onChangeText={(v) =>
              setDraft((d) => ({
                ...d,
                phoneNumber: [d.phoneNumber[0] ?? "", v],
              }))
            }
            style={[styles.input, { borderColor: border, color: text }]}
            placeholder="+33 1 00 00 00 00"
            placeholderTextColor={muted}
          />
        </View>

        <View style={[styles.inputsCol, styles.rightInputsCol]}>
          <View style={styles.statusBox}>
            <Select<Status>
              label="Status"
              value={draft.status ?? null}
              options={contactStatusOptions}
              onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
              searchable={false}
              showLabel={true}
            />
          </View>

          {/* Même note que la colonne « Note » du mode Call */}
          <View style={styles.noteBox}>
            <Text style={[styles.label, { color: muted }]}>Note</Text>
            <TextInput
              value={draft.callNote}
              onChangeText={(v) => setDraft((d) => ({ ...d, callNote: v }))}
              onFocus={() => {
                noteAtFocusRef.current = draft.callNote;
              }}
              onBlur={() =>
                setDraft((d) => {
                  const dated = withNoteDate(
                    noteAtFocusRef.current,
                    d.callNote
                  );
                  return dated === d.callNote ? d : { ...d, callNote: dated };
                })
              }
              multiline
              maxLength={CALL_NOTE_MAX_LENGTH}
              style={[
                styles.input,
                styles.noteInput,
                { borderColor: border, color: text },
              ]}
              placeholder="Notes d'appel…"
              placeholderTextColor={muted}
            />
          </View>
        </View>
      </View>

      <View style={styles.content}>
        <View style={styles.inputsCol}>
          <ContactList
            title={"Historique des Emails"}
            emptyListPlaceHolder={"Aucun Email envoyés"}
            shouldFetch={shouldFetch}
            isLoading={listEmailIsLoading}
            data={emailRows}
          />
        </View>

        <View style={styles.inputsCol}>
          <ContactList
            title={"Services"}
            emptyListPlaceHolder={"Pas de Services notés"}
            shouldFetch={shouldFetch}
            isLoading={todosIsLoading}
            data={serviceRows}
            onAddLine={onAddService}
            onCheckRow={async (
              id: string,
              draftSubject: string,
              checked: boolean
            ) => {
              await setTodoDone(id, checked);
              listRef.current?.setDraftFromOutside(draftSubject);
            }}
          />
        </View>

        <View style={styles.inputsCol}>
          <ContactList
            ref={listRef}
            title={"Rappels"}
            emptyListPlaceHolder={"Pas de Rappels notés"}
            shouldFetch={shouldFetch}
            isLoading={todosIsLoading}
            data={reminderRows}
            onAddLine={onAddReminder}
            onCheckRow={async (
              id: string,
              _draftSubject: string,
              checked: boolean
            ) => {
              await setTodoDone(id, checked);
            }}
          />
        </View>
      </View>

      <ConfirmDialog
        open={emailConflict !== null}
        title="Ce contact existe déjà"
        message={`Un contact avec l'email « ${
          emailConflict?.email ?? ""
        } » existe déjà dans notre base de données.`}
        cancelText="Fermer"
        confirmText={
          emailConflict?.existingContactId ? "Ouvrir le contact" : "OK"
        }
        danger={false}
        confirmFirst
        lightButtons
        onCancel={closeEmailConflict}
        onConfirm={openConflictingContact}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
  },
  topRow: {
    height: 64,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#1F536E",
  },
  topLeft: {
    flexShrink: 1,
    minWidth: 200,
    flexDirection: "column",
  },
  title: {
    fontSize: 18,
    fontWeight: "800",
  },
  topRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  statusBox: {
    width: 180,
    gap: 4,
  },
  // Mêmes gap / padding horizontal que `content` : colonnes alignées.
  noteBox: {
    alignSelf: "stretch",
    gap: 8,
  },
  noteInput: {
    height: 96,
    paddingVertical: 8,
    textAlignVertical: "top",
  },
  groupRow: {
    flexDirection: "row",
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  groupField: {
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  content: {
    flex: 1,
    minHeight: 0,
    padding: 16,
    flexDirection: "row",
    gap: 16,
  },
  inputsCol: {
    flex: 1,
    gap: 8,
    flexDirection: "column",
  },
  rightInputsCol: {
    alignItems: "flex-end",
  },
  label: {
    fontSize: 12,
    fontWeight: "800",
    opacity: 0.9,
  },
  input: {
    height: 40,
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: "700",
    flexWrap: "wrap",
  },
});
