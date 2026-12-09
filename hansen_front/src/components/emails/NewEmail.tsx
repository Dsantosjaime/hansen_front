import Ionicons from "@expo/vector-icons/build/Ionicons";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Select } from "@/components/ui/Select";
import type { SelectOption } from "@/components/ui/select.types";
import { Spinner } from "@/components/ui/Spinner";
import { useThemeColor } from "@/hooks/use-theme-color";

import {
  SelectGroupsSubGroups,
  type GroupsAndSubGroupSelected,
} from "@/components/extract/SelectGroupsSubGroups";
import {
  getPendingVerificationConflict,
  getSendCampaignErrorMessage,
  type NamedSubGroup,
  type PendingVerificationConflict,
  type SendCampaignResult,
  useGetEmailMarketingTemplatesQuery,
  useMarkEmailMarketingCampaignAsSentMutation,
  useSendEmailMarketingCampaignMutation,
} from "@/services/emailApi";
import { useGetGroupsQuery } from "@/services/groupsApi";

import * as DocumentPicker from "expo-document-picker";

type Props = {
  onClose: () => void;
  handleSend?: (payload: {
    templateId: number;
    groups: GroupsAndSubGroupSelected;
    campaignId: number;
  }) => void | Promise<void>;
};

type UploadedAttachment = {
  attachmentUrl: string;
  filename: string;
  size: number;
  mimeType: string;
};

function confirmAction(params: { title: string; message: string }) {
  if (Platform.OS === "web") {
    return Promise.resolve(
      window.confirm(`${params.title}\n\n${params.message}`)
    );
  }

  return new Promise<boolean>((resolve) => {
    Alert.alert(params.title, params.message, [
      { text: "Annuler", style: "cancel", onPress: () => resolve(false) },
      { text: "Confirmer", style: "default", onPress: () => resolve(true) },
    ]);
  });
}

type SendDialog =
  | { kind: "info"; title: string; message: string }
  | { kind: "pending"; conflict: PendingVerificationConflict };

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

const subGroupNames = (list: NamedSubGroup[]) =>
  list.map((sg) => sg.name).join(", ");

function describeSendResult(result: SendCampaignResult) {
  const excluded =
    result.excludedCount > 0
      ? `\n\n${plural(result.excludedCount, "contact")} exclu${
          result.excludedCount > 1 ? "s" : ""
        } (hard bounce ou adresse rejetée par Bouncer).`
      : "";

  if (result.outcome === "VERIFYING") {
    return {
      title: "Vérification des adresses en cours",
      message:
        `${plural(result.toVerifyCount, "adresse")} en cours de vérification par Bouncer.\n\n` +
        "La campagne partira automatiquement à la fin de la vérification (quelques minutes). " +
        "Son statut est visible dans la liste des campagnes." +
        excluded,
    };
  }

  return {
    title: "Campagne envoyée",
    message:
      `Envoyée à ${plural(result.recipientsLogged ?? 0, "destinataire")}.` +
      excluded,
  };
}

function describePendingConflict(c: PendingVerificationConflict) {
  const pending = subGroupNames(c.pendingSubGroups);
  if (c.allPending) {
    return (
      `Ce template est déjà en cours de vérification pour tous les sous-groupes sélectionnés : ${pending}.\n\n` +
      "Attendez la fin de la vérification : la campagne partira automatiquement."
    );
  }
  return (
    `Ce template est déjà en cours de vérification pour : ${pending}.\n\n` +
    "Ces sous-groupes seront exclus de cet envoi.\n\n" +
    `Continuer avec : ${subGroupNames(c.remainingSubGroups)} ?`
  );
}

export function NewEmail({ onClose, handleSend }: Props) {
  const background = useThemeColor({}, "backgroundDark");
  const backgroundSecond = useThemeColor({}, "backgroundSecond");
  const text = useThemeColor({}, "text");
  const textDark = useThemeColor({}, "textDark");
  const border = useThemeColor({ dark: "#1F2937" }, "text");
  const muted = useThemeColor({ dark: "#9CA3AF" }, "text");

  const MAX_ATTACHMENT_SIZE = 4 * 1024 * 1024;

  const [attachmentAsset, setAttachmentAsset] =
    useState<DocumentPicker.DocumentPickerAsset | null>(null);

  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  const onPickAttachment = useCallback(async () => {
    const asset = await pickAttachmentWeb();
    if (!asset) return;

    if (typeof asset.size === "number" && asset.size > MAX_ATTACHMENT_SIZE) {
      console.warn("Fichier trop volumineux (max 4 Mo)");
      return;
    }

    setAttachmentAsset(asset);
  }, [MAX_ATTACHMENT_SIZE]);

  const onRemoveAttachment = useCallback(() => {
    setAttachmentAsset(null);
  }, []);

  const { data: groups = [], isFetching } = useGetGroupsQuery();

  const {
    data: templates = [],
    isFetching: templatesFetching,
    isLoading: templatesLoading,
  } = useGetEmailMarketingTemplatesQuery();

  const [sendCampaign, { isLoading: sending }] =
    useSendEmailMarketingCampaignMutation();

  const [markSent, { isLoading: marking }] =
    useMarkEmailMarketingCampaignAsSentMutation();

  const templatesBusy = templatesFetching || templatesLoading;
  const busy = sending || marking || uploadingAttachment;

  const templateOptions = useMemo<SelectOption<number>[]>(
    () =>
      templates.map((t) => ({
        value: t.id,
        label: `${t.subject} (${t.name})`,
      })),
    [templates]
  );

  const [templateId, setTemplateId] = useState<number | null>(null);

  const ALL = "__ALL__";
  const [filterGroupId, setFilterGroupId] = useState<string>(ALL);

  const filterOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: ALL, label: "Tous" },
      ...groups.map((g) => ({ value: g.id, label: g.name })),
    ],
    [groups]
  );

  const [selected, setSelected] = useState<GroupsAndSubGroupSelected>([]);

  const toIdsPayload = useCallback((sel: GroupsAndSubGroupSelected) => {
    const groupIds: string[] = [];
    const subGroupIds: string[] = [];

    for (const g of sel as any[]) {
      const gid = String(g?.id ?? "");
      if (gid) groupIds.push(gid);

      const sgs = (g?.subGroups ?? []) as any[];
      for (const sg of sgs) {
        const sid = String(sg?.id ?? sg?.value ?? "");
        if (sid) subGroupIds.push(sid);
      }
    }

    return { groupIds, subGroupIds };
  }, []);

  const canSend = useMemo(
    () => !!templateId && selected.length > 0 && !busy,
    [templateId, selected.length, busy]
  );

  const canMarkSent = useMemo(
    () => !!templateId && selected.length > 0 && !busy,
    [templateId, selected.length, busy]
  );

  // Pop-up de l'envoi : résultat, erreur, ou sous-groupes déjà en vérification.
  const [dialog, setDialog] = useState<SendDialog | null>(null);
  // Pièce jointe déjà envoyée au serveur : réutilisée si l'utilisateur approuve.
  const uploadedAttachmentUrlRef = useRef<string | undefined>(undefined);

  const resetForm = useCallback(() => {
    setSelected([]);
    setTemplateId(null);
    setAttachmentAsset(null);
    uploadedAttachmentUrlRef.current = undefined;
  }, []);

  const submit = useCallback(
    async (opts?: { excludePendingOverlap?: boolean }) => {
      if (!templateId) return;
      if (selected.length === 0) return;

      const { subGroupIds } = toIdsPayload(selected);

      try {
        let attachmentUrl = uploadedAttachmentUrlRef.current;
        if (attachmentAsset && !attachmentUrl) {
          setUploadingAttachment(true);
          const uploaded = await uploadAttachmentWeb(attachmentAsset);
          attachmentUrl = uploaded.attachmentUrl;
          uploadedAttachmentUrlRef.current = attachmentUrl;
        }

        const result = await sendCampaign({
          templateId,
          subGroupIds: subGroupIds.length ? subGroupIds : undefined,
          ...(attachmentUrl ? { attachmentUrl } : {}),
          ...(opts?.excludePendingOverlap
            ? { excludePendingOverlap: true }
            : {}),
        }).unwrap();

        if (result.outcome === "SENT") {
          await handleSend?.({
            templateId,
            groups: selected,
            campaignId: result.campaignId,
          });
        }

        setDialog({ kind: "info", ...describeSendResult(result) });
        resetForm();
      } catch (err) {
        const conflict = getPendingVerificationConflict(err);
        setDialog(
          conflict
            ? { kind: "pending", conflict }
            : {
                kind: "info",
                title: "Envoi impossible",
                message: getSendCampaignErrorMessage(err),
              }
        );
      } finally {
        setUploadingAttachment(false);
      }
    },
    [
      templateId,
      selected,
      toIdsPayload,
      attachmentAsset,
      sendCampaign,
      handleSend,
      resetForm,
    ]
  );

  const onSend = useCallback(() => submit(), [submit]);

  const onMarkAsAlreadySent = useCallback(async () => {
    if (!templateId) return;
    if (selected.length === 0) return;

    const ok = await confirmAction({
      title: "Marquer comme déjà envoyé",
      message:
        "Cette action bloquera l'envoi de ce template aux contacts existants des sous-groupes sélectionnés.\n\nLes nouveaux contacts ajoutés plus tard resteront éligibles.\n\nContinuer ?",
    });

    if (!ok) return;

    const { subGroupIds } = toIdsPayload(selected);

    // Important: on envoie uniquement subGroupIds pour ne pas inclure tout un groupe
    // si l'utilisateur n'a sélectionné que certains subgroups.
    await markSent({
      templateId,
      subGroupIds: subGroupIds.length ? subGroupIds : undefined,
    }).unwrap();

    // reset UI (comme après un envoi)
    setSelected([]);
    setTemplateId(null);
    setAttachmentAsset(null);
  }, [markSent, selected, templateId, toIdsPayload]);

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: background, borderColor: border },
      ]}
    >
      <View style={[styles.topRow, { backgroundColor: backgroundSecond }]}>
        <View style={styles.headerLeft}>
          <View style={styles.templateSelectWrap}>
            <Select<number>
              label="Template"
              value={templateId}
              options={templateOptions}
              onChange={setTemplateId}
              searchable
              searchPlaceholder={
                templatesBusy
                  ? "Chargement des templates..."
                  : "Choisir un template..."
              }
              disabled={templatesBusy || templateOptions.length === 0 || busy}
            />
          </View>

          <Pressable
            onPress={onPickAttachment}
            hitSlop={10}
            disabled={busy}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: busy ? 0.35 : pressed ? 0.7 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Ajouter une pièce jointe"
          >
            <Ionicons name="attach-outline" size={22} color={text} />
          </Pressable>
        </View>

        {attachmentAsset ? (
          <View style={styles.attachmentRow}>
            <Text
              numberOfLines={1}
              style={[styles.attachmentText, { color: textDark }]}
            >
              {attachmentAsset.name ?? "Pièce jointe"}
            </Text>

            <Pressable
              onPress={onRemoveAttachment}
              disabled={busy}
              hitSlop={10}
              style={({ pressed }) => [
                { opacity: busy ? 0.35 : pressed ? 0.7 : 1 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Retirer la pièce jointe"
            >
              <Ionicons
                name="close-circle-outline"
                size={18}
                color={textDark}
              />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.headerRight}>
          {/* ✅ NEW: bouton "marqué comme déjà envoyé" */}
          <Pressable
            onPress={onMarkAsAlreadySent}
            disabled={!canMarkSent}
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: !canMarkSent ? 0.35 : pressed ? 0.7 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Marquer comme déjà envoyé"
          >
            <Ionicons name="checkmark-done-outline" size={22} color={text} />
          </Pressable>

          <Pressable
            onPress={onSend}
            disabled={!canSend}
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: !canSend ? 0.35 : pressed ? 0.7 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Envoyer"
          >
            <Ionicons name="send-outline" size={22} color={text} />
          </Pressable>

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
            <Ionicons name="close" size={26} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>

      <View style={styles.content}>
        <View style={styles.filterRow}>
          <View style={{ flex: 1 }}>
            <Select<string>
              label="Filtrer"
              value={filterGroupId}
              options={filterOptions}
              onChange={setFilterGroupId}
              searchable
              searchPlaceholder="Rechercher un groupe..."
              disabled={isFetching || filterOptions.length === 0 || busy}
            />
          </View>

          <View style={styles.counters}>
            <Text style={[styles.counterText, { color: textDark }]}>
              {`Groupe(s): ${selected.length}`}
            </Text>
            <Text style={[styles.counterText, { color: textDark }]}>
              {`Sous-Groupe(s): ${selected.reduce(
                (sum: number, e: any) => sum + (e.subGroups?.length ?? 0),
                0
              )}`}
            </Text>
          </View>
        </View>

        <View style={[styles.card, { borderColor: border }]}>
          {isFetching ? (
            <View style={styles.center}>
              <Spinner />
              <Text style={[styles.loadingText, { color: muted }]}>
                Chargement…
              </Text>
            </View>
          ) : (
            <SelectGroupsSubGroups
              groups={groups}
              filterGroupId={filterGroupId === ALL ? null : filterGroupId}
              value={selected}
              onChange={setSelected}
            />
          )}
        </View>
      </View>

      <ConfirmDialog
        open={dialog !== null}
        title={
          dialog?.kind === "pending"
            ? "Sous-groupes déjà en vérification"
            : (dialog?.title ?? "")
        }
        message={
          dialog?.kind === "pending"
            ? describePendingConflict(dialog.conflict)
            : (dialog?.message ?? "")
        }
        // Sous-groupes en commun : « Approuver » relance sans eux.
        confirmText={
          dialog?.kind === "pending" && !dialog.conflict.allPending
            ? "Approuver"
            : "Fermer"
        }
        cancelText="Annuler"
        hideCancel={dialog?.kind !== "pending" || dialog.conflict.allPending}
        confirmFirst
        lightButtons
        onCancel={() => setDialog(null)}
        onConfirm={async () => {
          const approve =
            dialog?.kind === "pending" && !dialog.conflict.allPending;
          setDialog(null);
          if (approve) await submit({ excludePendingOverlap: true });
        }}
      />
    </View>
  );
}

async function pickAttachmentWeb(): Promise<DocumentPicker.DocumentPickerAsset | null> {
  const res = await DocumentPicker.getDocumentAsync({
    multiple: false,
    copyToCacheDirectory: false,
    type: [
      "application/pdf",
      "image/*",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  });

  if (res.canceled) return null;
  const asset = res.assets[0];

  const file = (asset as any).file as File | undefined;
  if (!file) {
    throw new Error(
      "DocumentPicker web: asset.file is missing. Cannot upload as multipart."
    );
  }

  return asset;
}

async function uploadAttachmentWeb(
  asset: DocumentPicker.DocumentPickerAsset
): Promise<UploadedAttachment> {
  const apiBase = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (!apiBase) throw new Error("EXPO_PUBLIC_API_BASE_URL is not set");

  const file = (asset as any).file as File | undefined;
  if (!file) throw new Error("Missing asset.file (web) — cannot upload.");

  const form = new FormData();
  form.append("file", file, file.name);

  const r = await fetch(`${apiBase}/campaign-attachments/upload`, {
    method: "POST",
    body: form,
  });

  if (!r.ok) throw new Error(await r.text());
  return await r.json();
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
  },
  headerLeft: {
    flex: 1,
    flexDirection: "row",
    minWidth: 0,
    justifyContent: "flex-start",
  },
  templateSelectWrap: {
    maxWidth: 520,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginLeft: 12,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },

  content: {
    flex: 1,
    minHeight: 0,
    padding: 16,
    gap: 12,
  },

  filterRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  counters: {
    alignItems: "flex-end",
    justifyContent: "center",
    gap: 4,
    minWidth: 160,
  },
  counterText: {
    fontSize: 13,
    fontWeight: "800",
  },

  card: {
    flex: 1,
    minHeight: 0,
    borderWidth: 1,
    borderRadius: 12,
    overflow: "hidden",
  },

  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  loadingText: { fontWeight: "700" },
  attachmentRow: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },

  attachmentText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
  },
});
