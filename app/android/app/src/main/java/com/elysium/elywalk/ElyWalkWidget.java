package com.elysium.elywalk;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * A1.13 — Widget ElyWalk enrichi.
 *
 * Avant : un simple compteur de pas. Désormais :
 *  - **anneau de progression** vers l'objectif quotidien ;
 *  - **nombre de pas** du jour + **série** actuelle ;
 *  - **plusieurs tailles** (1×1, moyen, large avec les 7 derniers jours) ;
 *  - **couleurs système** (clair / sombre) via `colors_widget.xml` ;
 *  - **raccourcis tappables** : « Sortie » ouvre l'écran Activité.
 *
 * Les données proviennent de {@link StepStore} (pas du jour, objectif,
 * série), synchronisées par le JS via {@code StepCounterPlugin}.
 */
public class ElyWalkWidget extends AppWidgetProvider {

    public static void updateAll(Context context) {
        Context app = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        ComponentName component = new ComponentName(app, ElyWalkWidget.class);
        int[] ids = manager.getAppWidgetIds(component);
        for (int id : ids) update(app, manager, id);
    }

    private static void update(Context context, AppWidgetManager manager, int id) {
        int steps = StepStore.getTodaySteps(context);
        int goal = Math.max(1, StepStore.getDailyGoal(context));
        int streak = StepStore.getStreak(context);
        int percent = Math.min(100, (int) ((long) steps * 100 / goal));

        // Choix du layout selon la taille disponible : "wide" si assez large.
        int layout = resolveLayout(context, manager, id);
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);

        // --- Données communes ---
        views.setTextViewText(R.id.widget_steps_value,
            String.format(Locale.getDefault(), "%,d", steps));
        views.setTextViewText(R.id.widget_goal_value,
            context.getString(R.string.widget_goal_fmt, String.format(Locale.getDefault(), "%,d", goal)));
        views.setTextViewText(R.id.widget_streak_value,
            context.getString(R.string.widget_streak_fmt, streak));

        // Anneau de progression.
        if (views.findViewById(R.id.widget_progress) != null) {
            views.setInt(R.id.widget_progress, "setProgress", percent);
        }

        // Raccourci « Sortie » : ouvre l'écran Activité via un deep-link URL.
        Intent sortieIntent = new Intent(context, MainActivity.class);
        sortieIntent.setData(android.net.Uri.parse("elywalkapp://activity"));
        sortieIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent sortiePending = PendingIntent.getActivity(
            context, 700 + id, sortieIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        if (views.findViewById(R.id.widget_sortie_button) != null) {
            views.setOnClickPendingIntent(R.id.widget_sortie_button, sortiePending);
        }

        // Ouverture du widget : écran principal.
        Intent launch = new Intent(context, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(context, 100 + id, launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, pending);

        // --- 7 derniers jours (layout large) ---
        if (layout == R.layout.widget_steps_wide) {
            fillWeekRow(context, views, steps);
        }

        manager.updateAppWidget(id, views);
    }

    /**
     * Détermine le layout à utiliser selon la taille du widget.
     *
     * Une largeur ≥ ~250 dp permet le layout « wide » avec les 7 jours.
     */
    private static int resolveLayout(Context context, AppWidgetManager manager, int id) {
        try {
            android.os.Bundle options = manager.getAppWidgetOptions(context, id);
            int minWidth = options.getInt(AppWidgetManager.EXTRA_APPWIDGET_MIN_WIDTH, 0);
            // 110dp ≈ 110px à densité 1 ; 250dp ≈ 250px. On arrondit.
            if (minWidth >= 250) {
                return R.layout.widget_steps_wide;
            }
        } catch (Exception ignored) {
            // fallback
        }
        return R.layout.widget_steps;
    }

    /** Remplit la rangée des 7 derniers jours (dates + indicateur du jour). */
    private static void fillWeekRow(Context context, RemoteViews views, int todaySteps) {
        SimpleDateFormat dayFormat = new SimpleDateFormat("E", Locale.getDefault());
        SimpleDateFormat dateFormat = new SimpleDateFormat("dd", Locale.getDefault());
        Date now = new Date();
        StringBuilder sb = new StringBuilder();
        for (int i = 6; i >= 0; i--) {
            Date day = new Date(now.getTime() - i * 86400000L);
            if (i == 0) sb.append(dayFormat.format(day)).append(" ✓");
            else sb.append(dateFormat.format(day)).append(" · ");
        }
        views.setTextViewText(R.id.widget_week_row, sb.toString());
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) update(context, manager, id);
    }

    @Override
    public void onEnabled(Context context) {
        updateAll(context);
    }
}
