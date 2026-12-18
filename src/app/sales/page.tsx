import React from 'react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import CheckoutScreen from '../components/CheckoutScreen';
import SalesShiftBar from '../components/SalesShiftBar';

export default function SalesCheckoutPage() {
  return (
    <AppLayout
      title="Sales / Checkout"
      subtitle="Scan barcode/SKU, sell products, and reduce stock instantly"
    >
      <PermissionGate permission="checkout">
        <div className="flex flex-col gap-3 px-2 py-2 sm:px-3 sm:py-3 lg:h-full lg:min-h-0">
          <SalesShiftBar />
          <div className="lg:min-h-0 lg:flex-1">
            <CheckoutScreen />
          </div>
        </div>
      </PermissionGate>
    </AppLayout>
  );
}
