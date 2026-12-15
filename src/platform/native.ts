import { Capacitor } from '@capacitor/core';
import { start as mount } from '../main';

export function start() {
  const platform = Capacitor.getPlatform();
  mount(platform === 'ios' ? 'ios' : 'android');
}
