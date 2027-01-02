package com.complyrer.app;

import android.content.Context;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** System print dialog for the current page (a web view has no window.print). */
@CapacitorPlugin(name = "PagePrinter")
public class PagePrinterPlugin extends Plugin {

    @PluginMethod
    public void print(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                PrintDocumentAdapter page = getBridge().getWebView().createPrintDocumentAdapter("Complyrer");
                // Resolve when the dialog is finished: the page keeps its print layout until then.
                manager.print("Complyrer", new FinishingAdapter(page, call::resolve), new PrintAttributes.Builder().build());
            } catch (Exception e) {
                call.reject("Printing is not available on this phone");
            }
        });
    }

    private static class FinishingAdapter extends PrintDocumentAdapter {

        private final PrintDocumentAdapter inner;
        private final Runnable finished;

        FinishingAdapter(PrintDocumentAdapter inner, Runnable finished) {
            this.inner = inner;
            this.finished = finished;
        }

        @Override
        public void onStart() {
            inner.onStart();
        }

        @Override
        public void onLayout(PrintAttributes before, PrintAttributes after, CancellationSignal cancel, LayoutResultCallback callback, Bundle extras) {
            inner.onLayout(before, after, cancel, callback, extras);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor out, CancellationSignal cancel, WriteResultCallback callback) {
            inner.onWrite(pages, out, cancel, callback);
        }

        @Override
        public void onFinish() {
            inner.onFinish();
            finished.run();
        }
    }
}
