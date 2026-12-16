import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Table } from "@/lib/services/tables";

const styles = StyleSheet.create({
  page: { padding: 28, fontSize: 8, fontFamily: "Helvetica" },
  h1: { fontSize: 14, marginBottom: 2 },
  h2: { fontSize: 10, color: "#555", marginBottom: 10 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#ddd", paddingVertical: 2 },
  head: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#333", paddingBottom: 3, fontFamily: "Helvetica-Bold" },
  cell: { paddingHorizontal: 2 },
  footer: { position: "absolute", bottom: 14, left: 28, right: 28, fontSize: 7, color: "#888", flexDirection: "row", justifyContent: "space-between" },
});

/** Generic table → PDF (landscape when wide). */
export async function renderTablePdf(tournament: string, table: Table): Promise<Buffer> {
  const numeric = new Set(table.numeric ?? []);
  // Column widths from content length.
  const lens = table.headers.map((h, i) => Math.max(h.length, ...table.rows.map((r) => String(r[i] ?? "").length), 2));
  const total = lens.reduce((a, b) => a + b, 0);
  const landscape = total > 110;
  const doc = (
    <Document title={`${tournament} — ${table.title}`}>
      <Page size="A4" orientation={landscape ? "landscape" : "portrait"} style={styles.page}>
        <Text style={styles.h1}>{tournament}</Text>
        <Text style={styles.h2}>{table.title}</Text>
        <View style={styles.head} fixed>
          {table.headers.map((h, i) => (
            <Text key={i} style={[styles.cell, { width: `${(lens[i] / total) * 100}%`, textAlign: numeric.has(i) ? "right" : "left" }]}>{h}</Text>
          ))}
        </View>
        {table.rows.map((r, ri) => (
          <View key={ri} style={styles.row} wrap={false}>
            {r.map((c, i) => (
              <Text key={i} style={[styles.cell, { width: `${(lens[i] / total) * 100}%`, textAlign: numeric.has(i) ? "right" : "left" }]}>{String(c)}</Text>
            ))}
          </View>
        ))}
        <View style={styles.footer} fixed>
          <Text>Generated {new Date().toISOString().slice(0, 16).replace("T", " ")} UTC</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}
