import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { Select } from "@/components/ui/Select";
import type { SelectOption } from "@/components/ui/select.types";
import { Spinner } from "@/components/ui/Spinner";
import { useThemeColor } from "@/hooks/use-theme-color";
import { getBouncerReasonLabel, type Contact } from "@/services/contactsApi";
import {
  getSendCampaignErrorMessage,
  type TransactionalEmailPreview,
  useGetTransactionalTemplatesQuery,
  usePreviewTransactionalEmailMutation,
  useSendTransactionalEmailMutation,
} from "@/services/emailApi";

type Props = {
  /** Contact destinataire ; null = fenêtre fermée. */
  contact: Contact | null;
  onClose: () => void;
  /** Envoi réussi (message de confirmation affiché par l'écran). */
  onSent?: (contact: Contact) => void;
};

/** Raison d'un refus (hard bounce Brevo ou raison Bouncer), en français. */
export function describeBlockedReason(reason: string | null | undefined) {
  if (!reason) return "";
  if (reason === "hard_bounce") return "adresse en hard bounce (Brevo)";
  return `adresse refusée par Bouncer : ${getBouncerReasonLabel(reason).toLowerCase()}`;
}

/** Message d'erreur d'envoi, avec la raison Bouncer / hard bounce si fournie. */
function sendErrorMessage(err: unknown) {
  const e = err as { data?: { code?: string; reason?: string } };
  if (e?.data?.code === "EMAIL_NOT_SENDABLE" && e.data.reason) {
    return `Email non envoyé : ${describeBlockedReason(e.data.reason)}.`;
  }
  return getSendCampaignErrorMessage(err);
}

/**
 * Mode Call : envoi d'un template Brevo tagué « transactionnel » à un seul
 * contact, avec aperçu. Les contrôles (hard bounce, Bouncer) sont faits par le
 * serveur à l'envoi.
 */
export function TransactionalEmailDialog({ contact, onClose, onSent }: Props) {
  const backgroundSecond = useThemeColor({}, "backgroundSecond");
  const text = useThemeColor({ dark: "#F9FAFB" }, "text");
  const muted = useThemeColor({ dark: "#9CA3AF" }, "text");
  const border = useThemeColor({ dark: "#1F2937" }, "text");
  const primary = useThemeColor({}, "background");

  const open = contact !== null;

  const { data: templates = [], isFetching: templatesLoading } =
    useGetTransactionalTemplatesQuery(undefined, { skip: !open });
  const [loadPreview, { isLoading: previewLoading }] =
    usePreviewTransactionalEmailMutation();
  const [sendEmail, { isLoading: sending }] =
    useSendTransactionalEmailMutation();

  const [templateId, setTemplateId] = useState<number | null>(null);
  const [preview, setPreview] = useState<TransactionalEmailPreview | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  // Nouvelle ouverture : on repart de zéro.
  useEffect(() => {
    setTemplateId(null);
    setPreview(null);
    setError(null);
  }, [contact?.id]);

  // Aperçu à chaque choix de template.
  useEffect(() => {
    if (!contact || templateId === null) return;
    let cancelled = false;
    setPreview(null);
    setError(null);
    loadPreview({ contactId: contact.id, templateId })
      .unwrap()
      .then((p) => {
        if (!cancelled) setPreview(p);
      })
      .catch((err) => {
        if (!cancelled) setError(getSendCampaignErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [contact, templateId, loadPreview]);

  const templateOptions = useMemo<SelectOption<number>[]>(
    () =>
      templates.map((t) => ({
        value: t.id,
        label: t.name ? `${t.subject} (${t.name})` : t.subject,
      })),
    [templates]
  );

  const canSend =
    !!contact &&
    templateId !== null &&
    !!preview &&
    !preview.blockedReason &&
    !sending;

  const onSend = async () => {
    if (!contact || templateId === null) return;
    setError(null);
    try {
      await sendEmail({ contactId: contact.id, templateId }).unwrap();
      onSent?.(contact);
      onClose();
    } catch (err) {
      setError(sendErrorMessage(err));
    }
  };

  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: backgroundSecond, borderColor: border },
          ]}
        >
          <Text style={[styles.title, { color: text }]}>Envoyer un email</Text>

          <Select<number>
            label="Template"
            value={templateId}
            options={templateOptions}
            onChange={setTemplateId}
            placeholder={
              templatesLoading
                ? "Chargement des templates…"
                : templateOptions.length
                  ? "Choisir un template"
                  : "Aucun template tagué « transactionnel » dans Brevo"
            }
            searchable
            disabled={templatesLoading || !templateOptions.length || sending}
          />

          {previewLoading ? (
            <View style={styles.center}>
              <Spinner />
            </View>
          ) : null}

          {preview ? (
            <View style={styles.previewBox}>
              <Text style={[styles.meta, { color: muted }]}>
                À :{" "}
                <Text style={{ color: text }}>
                  {preview.to.name
                    ? `${preview.to.name} <${preview.to.email}>`
                    : preview.to.email}
                </Text>
              </Text>
              <Text style={[styles.meta, { color: muted }]}>
                Objet : <Text style={{ color: text }}>{preview.subject}</Text>
              </Text>

              {preview.blockedReason ? (
                <Text style={styles.blocked}>
                  Envoi impossible :{" "}
                  {describeBlockedReason(preview.blockedReason)}.
                </Text>
              ) : preview.needsVerification ? (
                <Text style={[styles.info, { color: muted }]}>
                  L&apos;adresse sera vérifiée par Bouncer avant l&apos;envoi (1
                  crédit).
                </Text>
              ) : null}

              <View style={[styles.htmlFrame, { borderColor: border }]}>
                {Platform.OS === "web" ? (
                  <iframe
                    title="Aperçu de l'email"
                    srcDoc={preview.htmlContent}
                    sandbox=""
                    style={{
                      width: "100%",
                      height: "100%",
                      border: "none",
                      background: "white",
                    }}
                  />
                ) : (
                  <Text style={{ color: muted, padding: 10 }}>
                    Aperçu disponible sur la version web.
                  </Text>
                )}
              </View>
            </View>
          ) : null}

          {error ? <Text style={styles.blocked}>{error}</Text> : null}

          <View style={styles.actions}>
            <Pressable
              onPress={onSend}
              disabled={!canSend}
              style={({ pressed }) => [
                styles.btn,
                { opacity: !canSend ? 0.45 : pressed ? 0.85 : 1 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Envoyer l'email"
            >
              <Text style={[styles.btnText, { color: primary }]}>
                {sending ? "Envoi…" : "Envoyer"}
              </Text>
            </Pressable>
            <Pressable
              onPress={onClose}
              disabled={sending}
              style={({ pressed }) => [
                styles.btn,
                { opacity: sending ? 0.45 : pressed ? 0.85 : 1 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Annuler"
            >
              <Text style={[styles.btnText, { color: primary }]}>Annuler</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    width: 720,
    maxWidth: "100%",
    maxHeight: "92%",
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    gap: 12,
  },
  title: { fontSize: 16, fontWeight: "800" },
  center: { alignItems: "center", paddingVertical: 12 },
  previewBox: { gap: 6, flexShrink: 1 },
  meta: { fontSize: 13, fontWeight: "700" },
  info: { fontSize: 12, fontWeight: "600" },
  blocked: { fontSize: 13, fontWeight: "700", color: "#B91C1C" },
  htmlFrame: {
    height: 360,
    borderWidth: 1,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: "white",
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
  },
  btn: {
    paddingHorizontal: 14,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  btnText: { fontSize: 14, fontWeight: "800" },
});
