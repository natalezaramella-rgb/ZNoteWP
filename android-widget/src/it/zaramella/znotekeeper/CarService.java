package it.zaramella.znotekeeper;

import android.content.Intent;

import androidx.annotation.NonNull;
import androidx.car.app.CarAppService;
import androidx.car.app.Screen;
import androidx.car.app.Session;
import androidx.car.app.validation.HostValidator;

/** Punto d'ingresso di Android Auto: agenda del giorno, Naviga, Fatto, azioni assegnate, dettatura. */
public class CarService extends CarAppService {
    @NonNull
    @Override
    public HostValidator createHostValidator() {
        // Solo gli host ufficiali (Android Auto, Android Automotive) elencati dalla libreria.
        return new HostValidator.Builder(getApplicationContext())
                .addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample)
                .build();
    }

    @NonNull
    @Override
    public Session onCreateSession() {
        return new Session() {
            @NonNull
            @Override
            public Screen onCreateScreen(@NonNull Intent intent) {
                return new AgendaScreen(getCarContext());
            }
        };
    }
}
