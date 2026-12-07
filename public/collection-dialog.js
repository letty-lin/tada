const duplicateName = 'A collection with this name already exists.';

export function openCollectionDialog({modal,description,inputId:id,maxLength,collections,create,onCreated}) {
  modal('Create a collection',description,
    `<label class="field-label" for="${id}">Collection name</label><input class="modal-input collection-name" id="${id}" placeholder="e.g. November moments" maxlength="${maxLength}" aria-describedby="modal-error" required autofocus>`,
    'Create collection',async () => {
      const name = input.value.trim();
      if (!name) return showNameError('Enter a collection name.');
      if (collections().some(collection => collection.name.toLowerCase() === name.toLowerCase())) {
        return showNameError(duplicateName);
      }
      submit.disabled = true;
      try {
        await create(name);
        onCreated(name);
      } catch (error) {
        if (error.message === duplicateName) showNameError(duplicateName);
        else problem.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });

  const input = document.getElementById(id);
  const problem = document.getElementById('modal-error');
  const submit = input.form.querySelector('button[type="submit"]');
  function showNameError(message) {
    input.setAttribute('aria-invalid','true');
    problem.textContent = message;
    input.focus();
  }
  input.addEventListener('invalid',event => {
    event.preventDefault();
    showNameError('Enter a collection name.');
  });
  input.addEventListener('input',() => {
    input.removeAttribute('aria-invalid');
    problem.textContent = '';
  });
}
