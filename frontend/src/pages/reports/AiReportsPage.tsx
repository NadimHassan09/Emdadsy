import { useOutletContext } from 'react-router-dom';

import { ReportWorkspace } from '../../components/reports/ReportWorkspace';

export function AiReportsPage() {
  const { isArabic } = useOutletContext<{ isArabic: boolean }>();
  return <ReportWorkspace isArabic={isArabic} />;
}
