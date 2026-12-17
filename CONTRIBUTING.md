# Como contribuir

Obrigado pelo interesse em melhorar o **crm-imobiliario**!

## Reportar problema ou sugerir função

Abra uma issue contando:

- o que você fez, o que aconteceu e o que esperava que acontecesse;
- se possível, um print da tela (sem dados reais de clientes).

## Enviar código (pull request)

1. Faça um fork do repositório e clone o seu fork.
2. Crie uma branch: `git checkout -b minha-melhoria`.
3. Instale e teste localmente:

   ```bash
   npm install
   npm run dev   # interface + API com KV simulado
   npm test      # testes da API — precisam continuar passando
   ```

4. Faça commits pequenos e descritivos, em português ou inglês.
5. Abra o pull request explicando o que mudou e por quê.

## Diretrizes simples

- **Sem dependências novas sem necessidade**: a proposta é rodar na Cloudflare gratuita com o mínimo de peças. A interface é HTML/CSS/JS puro, sem build.
- **Nunca envie senhas, tokens ou dados reais** de clientes no código, nos testes ou nos exemplos. Use dados fictícios marcados como exemplo.
- Textos da interface em **pt-BR**, claros para quem não é técnico.
- Mudanças na API devem manter compatibilidade com os dados já guardados no KV (migração suave, sem apagar nada).
