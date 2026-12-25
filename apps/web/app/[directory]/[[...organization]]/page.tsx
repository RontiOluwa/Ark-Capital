import { notFound } from 'next/navigation';
import { Portfolio } from '../../portfolio';

export default async function DirectoryPage({
  params,
}: {
  params: Promise<{ directory: string; organization?: string[] }>;
}) {
  const { directory, organization } = await params;
  if ((directory !== 'investors' && directory !== 'investees') || (organization?.length ?? 0) > 1) notFound();
  return <Portfolio screen={directory} organizationId={organization?.[0]} />;
}
