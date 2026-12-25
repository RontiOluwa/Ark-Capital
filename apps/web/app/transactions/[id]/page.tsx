import { Portfolio } from '../../portfolio';

export default async function TransactionPage({ params }: { params: Promise<{ id: string }> }) {
  return <Portfolio id={(await params).id} />;
}
