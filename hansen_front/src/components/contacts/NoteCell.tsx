import React, { useEffect, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Popover } from "@/components/ui/Popover";
import { useThemeColor } from "@/hooks/use-theme-color";

const PREVIEW_MAX_LINES = 4;
const PREVIEW_MAX_CHARS = 300;
export const CALL_NOTE_MAX_LENGTH = 10000; // = limite serveur

/** Premières lignes de la note pour l'infobulle de survol. */
function notePreview(note: string): string {
  const lines = note.split(/\r?\n/);
  let preview = lines.slice(0, PREVIEW_MAX_LINES).join("\n");
  let truncated = lines.length > PREVIEW_MAX_LINES;
  if (preview.length > PREVIEW_MAX_CHARS) {
    preview = preview.slice(0, PREVIEW_MAX_CHARS);
    truncated = true;
  }
  return truncated ? `${preview.trimEnd()}…` : preview;
}

type Props = {
  note: string | null | undefined;
  /** Enregistre la note (null = vide). Rejet = erreur affichée. */
  onSave: (next: string | null) => Promise<unknown>;
  /** Titre de la fenêtre, ex. « Note — DUPONT Marie ». */
  title?: string;
  disabled?: boolean;
};

/**
 * Colonne « Note » (mode Call) : première ligne dans la cellule, premières
 * lignes au survol, édition multi-lignes dans une fenêtre au clic.
 */
export function NoteCell({ note, onSave, title = "Note", disabled }: Props) {
  const anchorRef = useRef<View>(null);
  const [hovered, setHovered] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);

  const text = (note ?? "").trim();
  const firstLine = text.split(/\r?\n/)[0] ?? "";

  return (
    <View ref={anchorRef} style={styles.anchor}>
      <Pressable
        onPress={() => {
          setHovered(false);
          setEditorOpen(true);
        }}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={text ? "Modifier la note" : "Ajouter une note"}
        style={({ pressed }) => [styles.trigger, pressed && { opacity: 0.7 }]}
      >
        <Text
          style={[styles.text, !text && styles.placeholder]}
          numberOfLines={1}
        >
          {text ? firstLine : "Ajouter une note"}
        </Text>
      </Pressable>

      <Popover
        open={hovered && !!text && !editorOpen}
        anchorRef={anchorRef}
        interactive={false}
      >
        <View style={styles.tooltip}>
          <Text style={styles.tooltipText}>{notePreview(text)}</Text>
        </View>
      </Popover>

      <NoteEditor
        open={editorOpen}
        title={title}
        initialValue={note ?? ""}
        onClose={() => setEditorOpen(false)}
        onSave={onSave}
      />
    </View>
  );
}

function NoteEditor({
  open,
  title,
  initialValue,
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  initialValue: string;
  onClose: () => void;
  onSave: (next: string | null) => Promise<unknown>;
}) {
  const background = useThemeColor({}, "backgroundSecond");
  const primary = useThemeColor({}, "background");

  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Repart de la note enregistrée à chaque ouverture.
  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setError(null);
    }
  }, [open, initialValue]);

  const save = async () => {
    const next = value.trim();
    setSaving(true);
    setError(null);
    try {
      await onSave(next ? next : null);
      onClose();
    } catch {
      setError("Enregistrement impossible, réessayez.");
    } finally {
      setSaving(false);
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
        <View style={[styles.card, { backgroundColor: background }]}>
          <Text style={styles.cardTitle}>{title}</Text>

          <TextInput
            value={value}
            onChangeText={setValue}
            multiline
            autoFocus
            maxLength={CALL_NOTE_MAX_LENGTH}
            placeholder="Saisir une note…"
            placeholderTextColor="#94A3B8"
            style={styles.textarea}
          />

          {error ? <Text style={styles.cardError}>{error}</Text> : null}

          <View style={styles.actions}>
            <Pressable
              onPress={save}
              disabled={saving}
              style={({ pressed }) => [
                styles.btn,
                { opacity: saving ? 0.5 : pressed ? 0.85 : 1 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Enregistrer"
            >
              <Text style={[styles.btnText, { color: primary }]}>
                {saving ? "..." : "Enregistrer"}
              </Text>
            </Pressable>
            <Pressable
              onPress={onClose}
              disabled={saving}
              style={({ pressed }) => [
                styles.btn,
                { opacity: saving ? 0.5 : pressed ? 0.85 : 1 },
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
  anchor: { width: "100%" },
  trigger: { paddingVertical: 4 },
  text: { fontSize: 13, fontWeight: "600", color: "#0F172A" },
  placeholder: { color: "#94A3B8", fontStyle: "italic" },

  tooltip: {
    backgroundColor: "#0F172A",
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  tooltipText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 17,
  },

  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  card: {
    width: 560,
    maxWidth: "100%",
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  cardTitle: { fontSize: 16, fontWeight: "900", color: "#FFFFFF" },
  textarea: {
    minHeight: 200,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
    textAlignVertical: "top",
  },
  cardError: { fontSize: 12, fontWeight: "800", color: "#FECACA" },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 12 },
  btn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#FFFFFF",
    minWidth: 110,
    alignItems: "center",
  },
  btnText: { fontSize: 13, fontWeight: "900" },
});
