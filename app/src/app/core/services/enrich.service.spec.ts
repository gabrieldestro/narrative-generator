import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { EnrichService } from './enrich.service';
import { ApiService } from './api.service';
import { LoggingService } from './logging.service';
import type { EnrichResponse } from '../models/api-payloads.model';

describe('EnrichService', () => {
  let service: EnrichService;
  let apiSpy: jasmine.SpyObj<ApiService>;
  let logSpy: jasmine.SpyObj<LoggingService>;

  beforeEach(() => {
    apiSpy = jasmine.createSpyObj<ApiService>('ApiService', ['enrichField']);
    logSpy = jasmine.createSpyObj<LoggingService>('LoggingService', ['error', 'warn', 'info', 'debug']);
    TestBed.configureTestingModule({
      providers: [
        EnrichService,
        { provide: ApiService, useValue: apiSpy },
        { provide: LoggingService, useValue: logSpy },
      ],
    });
    service = TestBed.inject(EnrichService);
  });

  it('should return enriched text from backend', () => {
    apiSpy.enrichField.and.returnValue(of({ enriched: 'texto rico' }));
    let result: EnrichResponse | undefined;
    service.enrichField({ field: 'Descrição', value: 'texto' }).subscribe((r) => (result = r));
    expect(apiSpy.enrichField).toHaveBeenCalled();
    expect(result?.enriched).toBe('texto rico');
  });

  it('should keep original value and log structured error on enrich failure', () => {
    const err = new Error('falha');
    apiSpy.enrichField.and.returnValue(throwError(() => err));
    let result: EnrichResponse | undefined;
    service.enrichField({ field: 'Descrição', value: 'original' }).subscribe((r) => (result = r));
    expect(result?.enriched).toBe('original');
    expect(logSpy.error).toHaveBeenCalledWith(
      'EnrichService: falha ao enriquecer campo, mantendo valor original',
      err,
      { field: 'Descrição', mode: 'enrich' },
    );
  });

  it('should keep original value and log structured error on summarize failure', () => {
    const err = new Error('falha resumo');
    apiSpy.enrichField.and.returnValue(throwError(() => err));
    let result: EnrichResponse | undefined;
    service.summarizeField({ field: 'História', value: 'original longo' }).subscribe((r) => (result = r));
    expect(result?.enriched).toBe('original longo');
    expect(logSpy.error).toHaveBeenCalledWith(
      'EnrichService: falha ao resumir campo, mantendo valor original',
      err,
      { field: 'História', mode: 'summarize' },
    );
  });
});
