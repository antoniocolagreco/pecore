UPDATE agents SET color = 'purple'
WHERE id IN ('assistant', 'agent-default') AND kind = 'agent' AND color = 'gray';
