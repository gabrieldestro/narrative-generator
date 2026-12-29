import { Component, Input, ChangeDetectionStrategy } from '@angular/core';

@Component({
  selector: 'ng-inventory-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inventory-panel.component.html',
  styleUrl: './inventory-panel.component.scss'
})
export class InventoryPanelComponent {
  @Input() items: string[] = [];
}
