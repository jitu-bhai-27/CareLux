import { router, useLocalSearchParams } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { Banner, Button, Card, ErrorState, Pill, Screen, SectionTitle, SkeletonList, Text } from '@/components/ui';
import { doctorTitle, formatDate, formatDateTime, rupees } from '@/lib/format';
import { useQuery } from '@/state/useQuery';
import { spacing } from '@/theme/tokens';

interface Rx { medicine: string; dose?: string; route?: string; frequency?: string; duration?: string; instructions?: string }
interface Visit {
  id: string; booking_id: string; completed_at: string | null; doctor_id: string; doctor_name: string; specialty: string;
  qualification: string; registration_number: string; registration_council: string; patient_name: string; dependent_name: string | null;
  state: 'final' | 'amended'; version: number; chief_complaint: string; history_text: string | null; examination: string | null; assessment: string | null;
  treatment: string | null; advice: string | null; followup_plan: string | null; followup_date: string | null; tests_recommended: (string | { name: string })[] | null;
  prescription: Rx[] | null; amend_reason: string | null; signed_at: string | null; fee_snapshot: { amount_paise: number };
  versions: { version: number; state: string; amend_reason: string | null; created_at: string }[];
  attachments: { id: string; mime_type: string; size_bytes: number }[];
}

export default function VisitReport() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery(() => api.get<Visit>(`/visits/${id}`), [id]);
  const [pdfError, setPdfError] = useState<string | null>(null);

  if (q.loading) return <Screen><SkeletonList n={4} h={110} /></Screen>;
  if (q.error || !q.data) return <Screen><ErrorState error={q.error} onRetry={q.reload} /></Screen>;
  const v = q.data;

  // The PDF is downloaded with the auth header, saved in the app's private cache, then handed to the share sheet.
  const sharePdf = async () => {
    setPdfError(null);
    try {
      const target = `${FileSystem.cacheDirectory}carelux-report-${v.id.slice(0, 8)}.pdf`;
      const res = await FileSystem.downloadAsync(`${api.baseUrl}/visits/${v.id}/prescription.pdf`, target, { headers: api.authHeader() });
      if (res.status !== 200) throw new Error('Could not prepare the PDF. Please try again.');
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
      await Sharing.shareAsync(res.uri, { mimeType: 'application/pdf', dialogTitle: 'Share visit report', UTI: 'com.adobe.pdf' });
    } catch (e: any) {
      setPdfError(e.message ?? 'Could not prepare the PDF.');
    }
  };

  const Section = ({ title, text }: { title: string; text?: string | null }) => (text ? <><SectionTitle>{title}</SectionTitle><Card><Text>{text}</Text></Card></> : null);
  const tests = (v.tests_recommended ?? []).map((t) => (typeof t === 'string' ? t : t.name)).filter(Boolean);

  return (
    <Screen>
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Pill label={v.state === 'amended' ? `Amended · version ${v.version}` : 'Final'} tone={v.state === 'amended' ? 'warning' : 'success'} icon={v.state === 'amended' ? 'create' : 'checkmark-circle'} />
        </View>
        <Text variant="heading">{doctorTitle(v.doctor_name)}</Text>
        <Text color="secondary">{v.qualification} · {v.specialty}</Text>
        <Text variant="caption" color="secondary">Registration {v.registration_number} ({v.registration_council})</Text>
        <Text variant="caption" color="secondary">Patient: {v.dependent_name ?? v.patient_name} · {formatDate(v.completed_at)}</Text>
      </Card>

      {v.state === 'amended' && v.amend_reason ? <View style={{ marginTop: spacing.md }}><Banner tone="warning" title="This report was corrected" message={`Reason: ${v.amend_reason}`} /></View> : null}

      <Section title="Your complaint" text={v.history_text ?? v.chief_complaint} />
      <Section title="Examination" text={v.examination} />
      <Section title="Assessment" text={v.assessment} />
      <Section title="Treatment" text={v.treatment} />

      {v.prescription && v.prescription.length > 0 ? (
        <>
          <SectionTitle>Prescription</SectionTitle>
          <Card style={{ gap: spacing.md }}>
            {v.prescription.map((m, i) => (
              <View key={i} accessible accessibilityLabel={`${m.medicine} ${m.dose ?? ''} ${m.frequency ?? ''} ${m.duration ?? ''}`}>
                <Text variant="bodyStrong">{i + 1}. {m.medicine}</Text>
                <Text color="secondary">{[m.dose, m.route, m.frequency, m.duration].filter(Boolean).join(' · ')}</Text>
                {m.instructions ? <Text variant="caption">{m.instructions}</Text> : null}
              </View>
            ))}
            <Text variant="caption" color="secondary">Take medicines only as your doctor advised. Ask your doctor or pharmacist if unsure.</Text>
          </Card>
        </>
      ) : null}

      {tests.length ? <Section title="Tests recommended" text={tests.join('\n')} /> : null}
      <Section title="Advice" text={v.advice} />
      {v.followup_plan || v.followup_date ? <Section title="Follow-up" text={[v.followup_plan, v.followup_date ? `Recommended date: ${formatDate(v.followup_date)}` : null].filter(Boolean).join('\n')} /> : null}

      {v.attachments.length ? (
        <>
          <SectionTitle>Attachments</SectionTitle>
          <Card><Text color="secondary">{v.attachments.length} file{v.attachments.length > 1 ? 's' : ''} attached by your doctor. Viewing attachments arrives in the next update.</Text></Card>
        </>
      ) : null}

      {v.versions.length > 1 ? (
        <>
          <SectionTitle>Version history</SectionTitle>
          <Card style={{ gap: spacing.sm }}>
            {v.versions.map((x) => (
              <View key={x.version}>
                <Text variant="bodyStrong">Version {x.version} · {x.state === 'amended' ? 'Amended' : 'Final'}</Text>
                <Text variant="caption" color="secondary">{formatDateTime(x.created_at)}{x.amend_reason ? ` · ${x.amend_reason}` : ''}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle>Fee</SectionTitle>
      <Card><Text>{rupees(v.fee_snapshot?.amount_paise)} · paid directly to the doctor</Text></Card>

      {pdfError ? <View style={{ marginTop: spacing.lg }}><Banner tone="danger" message={pdfError} /></View> : null}
      <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
        <Button title="Download or share PDF" icon="share-outline" onPress={sharePdf} />
        <Button title="Rate this visit" icon="star-outline" variant="secondary" onPress={() => router.push({ pathname: '/review/[visitId]', params: { visitId: v.id } })} />
        <Button title="Message doctor" icon="chatbubble-outline" variant="tertiary" onPress={async () => {
          const r = await api.post<{ id: string }>('/conversations', { doctor_id: v.doctor_id });
          router.push({ pathname: '/chats/[id]', params: { id: r.id } });
        }} />
      </View>
      <Text variant="caption" color="secondary" style={{ marginTop: spacing.lg }}>Only your doctor can change this report. Sharing the PDF is your choice and is recorded in your privacy log.</Text>
    </Screen>
  );
}
