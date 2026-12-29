import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ApiService } from './api.service';
import { LoggingService } from './logging.service';
import type { EnrichPayload, EnrichResponse } from '../models/api-payloads.model';

@Injectable({ providedIn: 'root' })
export class EnrichService {
  private readonly api = inject(ApiService);
  private readonly log = inject(LoggingService);

  enrichField(payload: EnrichPayload): Observable<EnrichResponse> {
    return this.api.enrichField(payload).pipe(
      catchError((err) => {
        // Em caso de falha (rede/LLM), devolve o valor original para não quebrar o fluxo do usuário.
        this.log.error('EnrichService: falha ao enriquecer campo, mantendo valor original', err, {
          field: payload.field,
          mode: 'enrich',
        });
        return of({ enriched: payload.value });
      }),
    );
  }

  summarizeField(payload: EnrichPayload): Observable<EnrichResponse> {
    return this.api.enrichField({ ...payload, action: 'summarize' }).pipe(
      catchError((err) => {
        // Em caso de falha (rede/LLM), devolve o valor original para não quebrar o fluxo do usuário.
        this.log.error('EnrichService: falha ao resumir campo, mantendo valor original', err, {
          field: payload.field,
          mode: 'summarize',
        });
        return of({ enriched: payload.value });
      }),
    );
  }
}
