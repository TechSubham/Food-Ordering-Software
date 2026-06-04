import React from 'react';

function PaymentFailure() {
  return (
    <div className="flex items-center justify-center min-h-screen bg-orange-50 font-sans">
      <div className="w-full max-w-md p-8 m-4 text-center bg-white rounded-2xl shadow-lg">
        
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-orange-100">
          <svg 
            xmlns="http://www.w3.org/2000/svg" 
            className="h-8 w-8 text-orange-500" 
            fill="none" 
            viewBox="0 0 24 24" 
            stroke="currentColor"
            strokeWidth={2}
          >
            <path 
              strokeLinecap="round" 
              strokeLinejoin="round" 
              d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" 
            />
          </svg>
        </div>

        <h1 className="text-3xl font-bold text-slate-800 mb-2">
          Payment Failed
        </h1>

        <p className="text-slate-600 mb-8">
          Unfortunately, we couldn't process your payment.
        </p>

        <div className="p-4 bg-slate-50 rounded-lg">
          <p className="text-sm text-slate-700">
            To see the transaction details or the status of any potential refunds, please visit your receipts page.
            <br />
            <a 
              href="/receipts" 
              className="mt-2 inline-block font-semibold text-orange-600 hover:text-orange-500 transition-colors duration-200"
            >
              Go to Receipts &rarr;
            </a>
          </p>
        </div>

      </div>
    </div>
  );
}

export default PaymentFailure;

