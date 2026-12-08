import { redirect } from 'next/navigation';

export default function WarehouseReportsPage() {
  redirect('/reports?view=warehouse-ledger');
}
