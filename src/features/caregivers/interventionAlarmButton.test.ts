import {it,expect} from 'vitest';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {FloatingCaregiverAlertButton} from '../../app/navigation/AppNavigation';
it('shows a distinct active state and disables the alarm during cooldown',()=>{
 const render=(active:boolean,cooldown:number)=>renderToStaticMarkup(React.createElement(FloatingCaregiverAlertButton,{caregiverAlertSending:false,caregiverInterventionActive:active,caregiverAlarmCooldown:cooldown,selectedCaregiverAlertTargetName:'Auxiliaire',sendCaregiverAlert:()=>{}}));
 expect(render(false,0)).not.toContain('disabled=""');
 expect(render(true,0)).toContain('aria-pressed="true"');expect(render(true,0)).toContain('FIN');expect(render(true,0)).toContain('#45e8bd');
 expect(render(false,3)).toContain('disabled=""');expect(render(false,3)).toContain('3 s');expect(render(false,3)).toContain('#64748b');
});
