import React from 'react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import WarehouseScreen, { type WarehouseView } from './WarehouseScreen';

const pageCopy: Record<WarehouseView, { title: string; subtitle: string }> = {
  overview: {
    title: 'Inventory House overview',
    subtitle: 'Monitor warehouse stock, open transfers, locations, and recent activity',
  },
  receive: {
    title: 'Receive into warehouse',
    subtitle: 'Record supplier or market receipts as non-sellable warehouse stock',
  },
  process: {
    title: 'Process warehouse items',
    subtitle: 'Convert received warehouse inputs into finished stock eligible for transfer',
  },
  release: {
    title: 'Release and receive transfers',
    subtitle: 'Approve, dispatch, and confirm transfers into selling stores',
  },
  approvals: {
    title: 'Inventory House approvals',
    subtitle:
      'Authorize releases and accept dispatched stock into POS with complete product metadata',
  },
  products: {
    title: 'Warehouse product list',
    subtitle: 'Manage the separate product catalog used for warehouse receiving',
  },
  locations: {
    title: 'Warehouse locations',
    subtitle: 'Manage warehouses, selling stores, branches, and location access',
  },
};

export default function WarehouseRoute({ view }: { view: WarehouseView }) {
  const copy = pageCopy[view];
  return (
    <AppLayout title={copy.title} subtitle={copy.subtitle}>
      <PermissionGate permission="warehouse-view">
        <WarehouseScreen view={view} />
      </PermissionGate>
    </AppLayout>
  );
}
